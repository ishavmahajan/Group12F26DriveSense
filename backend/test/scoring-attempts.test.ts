import assert from "node:assert/strict";
import { test } from "node:test";
import { createMockScoringAdapter } from "../src/scoring/mock-scoring-adapter";
import { createRetryingScoringAdapter } from "../src/scoring/retrying-scoring-adapter";
import { ScoringProviderError } from "../src/scoring/scoring-provider-error";
import {
  createScoringService,
  ScoringError,
} from "../src/scoring/scoring-service";
import {
  completedScore,
  DRIVER_ID,
  fixture,
  TRIP_ID,
} from "./helpers/scoring-fixture";

test("another worker returns processing without starting another job", async () => {
  const f = fixture();
  const otherWorker = createScoringService(
    f.repository,
    f.adapter,
    f.attempts,
  );

  const mock = createMockScoringAdapter();
  let release!: () => void;
  let notifyStarted!: () => void;

  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });

  const started = new Promise<void>((resolve) => {
    notifyStarted = resolve;
  });

  f.adapter.score = async (input) => {
    f.state.adapterCalls += 1;
    notifyStarted();
    await gate;
    return mock.score(input);
  };

  const first = f.service.submit(DRIVER_ID, TRIP_ID);
  await started;

  try {
    const result = await otherWorker.submit(DRIVER_ID, TRIP_ID);

    assert.deepEqual(result, {
      trip_id: TRIP_ID,
      scoring_status: "processing",
      score: null,
    });

    assert.equal(f.state.adapterCalls, 1);
    assert.equal(f.state.saves, 0);
    assert.equal(f.state.failureCalls, 0);
  } finally {
    release();
  }

  assert.equal(completedScore(await first).value, 75);
  assert.equal(f.state.saves, 1);
});

test("temporary failure retries while the same attempt owns the trip", async () => {
  const f = fixture();
  const mock = createMockScoringAdapter();
  const delays: number[] = [];
  let calls = 0;

  f.adapter.score = createRetryingScoringAdapter(
    {
      async score(input) {
        calls += 1;

        if (calls === 1) {
          throw new ScoringProviderError("timeout", "Provider timed out");
        }

        return mock.score(input);
      },
    },
    async (delay) => {
      assert.equal(f.state.status, "processing");
      delays.push(delay);
    },
  ).score;

  const result = await f.service.submit(DRIVER_ID, TRIP_ID);

  assert.equal(completedScore(result).value, 75);
  assert.equal(calls, 2);
  assert.deepEqual(delays, [500]);
  assert.equal(f.state.claimCalls, 1);
  assert.equal(f.state.saves, 1);
  assert.equal(f.state.failureWrites, 0);
});

test("exhausted retries record one safe failure code", async () => {
  const f = fixture();
  let calls = 0;

  f.adapter.score = createRetryingScoringAdapter(
    {
      async score() {
        calls += 1;
        throw new ScoringProviderError(
          "rate_limited",
          "Private provider details",
        );
      },
    },
    async () => {},
  ).score;

  await assert.rejects(
    f.service.submit(DRIVER_ID, TRIP_ID),
    (error: unknown) =>
      error instanceof ScoringError &&
      error.status === 503 &&
      error.failureCode === "rate_limited" &&
      !error.message.includes("Private"),
  );

  assert.equal(calls, 3);
  assert.equal(f.state.status, "failed");
  assert.equal(f.state.failureCode, "rate_limited");
  assert.equal(f.state.attemptId, null);
  assert.equal(f.state.failureWrites, 1);
  assert.equal(f.state.saves, 0);
});

test("an old attempt cannot complete or fail a newer attempt", async () => {
  const f = fixture();
  const mock = createMockScoringAdapter();

  f.adapter.score = async (input) => {
    f.state.attemptId = "newer-worker";
    return mock.score(input);
  };

  await assert.rejects(
    f.service.submit(DRIVER_ID, TRIP_ID),
    (error: unknown) =>
      error instanceof ScoringError && error.status === 503,
  );

  assert.equal(f.state.status, "processing");
  assert.equal(f.state.attemptId, "newer-worker");
  assert.equal(f.state.stored, null);
  assert.equal(f.state.saves, 0);
  assert.equal(f.state.failureWrites, 0);
});

test("a failed claim never starts scoring or writes failure state", async () => {
  const f = fixture();

  f.attempts.claim = async () => ({
    data: null,
    error: { message: "Private connection details" },
  });

  await assert.rejects(
    f.service.submit(DRIVER_ID, TRIP_ID),
    (error: unknown) =>
      error instanceof ScoringError &&
      error.status === 503 &&
      error.failureCode === "storage_error" &&
      !error.message.includes("Private"),
  );

  assert.equal(f.state.adapterCalls, 0);
  assert.equal(f.state.failureCalls, 0);
  assert.equal(f.state.saves, 0);
});

test("failure-recording errors are surfaced without exposing database details", async () => {
  const f = fixture();

  f.adapter.score = async () => {
    throw new ScoringProviderError("timeout", "Private provider details");
  };

  f.attempts.fail = async () => ({
    data: null,
    error: { message: "Private database details" },
  });

  await assert.rejects(
    f.service.submit(DRIVER_ID, TRIP_ID),
    (error: unknown) =>
      error instanceof ScoringError &&
      error.status === 503 &&
      error.failureCode === "storage_error" &&
      !error.message.includes("Private"),
  );

  assert.equal(f.state.status, "processing");
  assert.equal(f.state.saves, 0);
});

test("a read error after saving cannot undo completion or cause rescoring", async () => {
  const f = fixture();
  const findScore = f.repository.findScore;

  f.repository.findScore = async () => ({
    data: null,
    error: { message: "Read failed" },
  });

  await assert.rejects(
    f.service.submit(DRIVER_ID, TRIP_ID),
    (error: unknown) =>
      error instanceof ScoringError && error.status === 503,
  );

  assert.equal(f.state.status, "completed");
  assert.equal(f.state.failureWrites, 0);

  f.repository.findScore = findScore;

  const result = await f.service.submit(DRIVER_ID, TRIP_ID);

  assert.equal(completedScore(result).value, 75);
  assert.equal(f.state.adapterCalls, 1);
  assert.equal(f.state.saves, 1);
});