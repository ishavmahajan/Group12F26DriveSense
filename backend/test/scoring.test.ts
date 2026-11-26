import assert from "node:assert/strict";
import { test } from "node:test";
import { createMockScoringAdapter } from "../src/scoring/mock-scoring-adapter";
import { createScoringService, ScoringError } from "../src/scoring/scoring-service";
import type { DrivingScore } from "../src/types/scoring";
import {
  completedScore,
  DRIVER_ID,
  fixture,
  OTHER_DRIVER_ID,
  TRIP_ID,
  trip,
} from "./helpers/scoring-fixture";

test("a valid owned trip receives a stored, clearly labelled mock score", async () => {
  const f = fixture();
  const result = await f.service.submit(DRIVER_ID, TRIP_ID);
  const score = completedScore(result);

  assert.equal(score.trip_id, TRIP_ID);
  assert.equal(score.value, 75);
  assert.equal(score.source, "mock");
  assert.ok(Number.isFinite(Date.parse(score.scored_at)));

  assert.deepEqual(result, {
    trip_id: TRIP_ID,
    scoring_status: "completed",
    score: f.state.stored,
  });

  assert.equal(f.state.adapterCalls, 1);
  assert.equal(f.state.saves, 1);
  assert.equal(f.state.status, "completed");
  assert.equal(f.state.attemptId, null);
  assert.equal(f.state.failureCode, null);
});

test("another driver cannot score the trip", async () => {
  const f = fixture();

  await assert.rejects(
    f.service.submit(OTHER_DRIVER_ID, TRIP_ID),
    (error: unknown) =>
      error instanceof ScoringError && error.status === 404,
  );

  assert.equal(f.state.adapterCalls, 0);
  assert.equal(f.state.saves, 0);
  assert.equal(f.state.failureWrites, 0);
});

test("empty GPS data and unsupported acceleration units are rejected before scoring", async () => {
  const empty = structuredClone(trip);
  empty.readings = [];

  const wrongUnit = structuredClone(trip);
  wrongUnit.motion_readings[0].unit = "m/s2";

  for (const input of [empty, wrongUnit]) {
    const f = fixture(input);

    await assert.rejects(
      f.service.submit(DRIVER_ID, TRIP_ID),
      (error: unknown) =>
        error instanceof ScoringError && error.status === 400,
    );

    assert.equal(f.state.adapterCalls, 0);
    assert.equal(f.state.saves, 0);
    assert.equal(f.state.status, "failed");
    assert.equal(f.state.failureCode, "invalid_input");
  }
});

test("invalid scoring responses are never saved", async () => {
  const valid: DrivingScore = {
    trip_id: TRIP_ID,
    value: 75,
    source: "mock",
    scored_at: "2026-11-19T14:02:00Z",
  };

  const invalidResults: unknown[] = [
    { ...valid, trip_id: OTHER_DRIVER_ID },
    { ...valid, value: 101 },
    { ...valid, value: -1 },
    { ...valid, value: Number.NaN },
    { ...valid, source: "unknown" },
    { ...valid, scored_at: "invalid-date" },
  ];

  for (const result of invalidResults) {
    const f = fixture();

    // Deliberately simulate a malformed provider response.
    f.adapter.score = async () => result as DrivingScore;

    await assert.rejects(
      f.service.submit(DRIVER_ID, TRIP_ID),
      (error: unknown) =>
        error instanceof ScoringError &&
        error.status === 503 &&
        error.failureCode === "invalid_response",
    );

    assert.equal(f.state.saves, 0);
    assert.equal(f.state.status, "failed");
    assert.equal(f.state.failureCode, "invalid_response");
  }
});

test("a repeated submission returns the existing score without scoring again", async () => {
  const f = fixture();

  const first = await f.service.submit(DRIVER_ID, TRIP_ID);
  const second = await f.service.submit(DRIVER_ID, TRIP_ID);

  assert.deepEqual(second, first);
  assert.equal(f.state.adapterCalls, 1);
  assert.equal(f.state.saves, 1);
});

test("simultaneous submissions share one scoring operation", async () => {
  const f = fixture();
  const mock = createMockScoringAdapter();

  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });

  f.adapter.score = async (input) => {
    f.state.adapterCalls += 1;
    await gate;
    return mock.score(input);
  };

  const first = f.service.submit(DRIVER_ID, TRIP_ID);
  const second = f.service.submit(DRIVER_ID, TRIP_ID);

  release();

  const results = await Promise.all([first, second]);

  assert.deepEqual(results[0], results[1]);
  assert.equal(f.state.claimCalls, 1);
  assert.equal(f.state.adapterCalls, 1);
  assert.equal(f.state.saves, 1);
});

test("a failed scoring attempt does not block a later attempt", async () => {
  const f = fixture();

  f.adapter.score = async () => {
    throw new Error("Provider unavailable");
  };

  await assert.rejects(
    f.service.submit(DRIVER_ID, TRIP_ID),
    (error: unknown) =>
      error instanceof ScoringError && error.status === 503,
  );

  assert.equal(f.state.saves, 0);
  assert.equal(f.state.status, "failed");
  assert.equal(f.state.failureCode, "scoring_failed");

  f.adapter.score = createMockScoringAdapter().score;

  const result = await f.service.submit(DRIVER_ID, TRIP_ID);

  assert.equal(completedScore(result).value, 75);
  assert.equal(f.state.saves, 1);
  assert.equal(f.state.status, "completed");
  assert.equal(f.state.failureCode, null);
});

test("database failures do not expose internal details", async () => {
  const f = fixture();

  f.attempts.complete = async () => ({
    data: null,
    error: { message: "Private database connection details" },
  });

  await assert.rejects(
    f.service.submit(DRIVER_ID, TRIP_ID),
    (error: unknown) =>
      error instanceof ScoringError &&
      error.status === 503 &&
      error.failureCode === "storage_error" &&
      !error.message.includes("Private"),
  );

  assert.equal(f.state.status, "failed");
  assert.equal(f.state.failureCode, "storage_error");
});


test("rule-based mode rejects demo/external adapter results before storage", async () => {
  for (const source of ["mock", "external"] as const) {
    const f = fixture();
    const adapter = { async score() { return { trip_id: TRIP_ID, value: 75, source, scored_at: new Date().toISOString() }; } };
    const service = createScoringService(f.repository, adapter, f.attempts, "rules-v1-proposed");
    await assert.rejects(service.submit(DRIVER_ID, TRIP_ID), (error: unknown) =>
      error instanceof ScoringError && error.failureCode === "invalid_response");
    assert.equal(f.state.saves, 0);
    assert.equal(f.state.failureCode, "invalid_response");
  }
});
