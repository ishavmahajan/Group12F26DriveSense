import assert from "node:assert/strict";
import { test } from "node:test";
import type { ScoringRepository } from "../src/repositories/scoring-repository";
import { createMockScoringAdapter } from "../src/scoring/mock-scoring-adapter";
import {
  createScoringService,
  ScoringError,
} from "../src/scoring/scoring-service";
import type {
  DrivingScore,
  ScoringAdapter,
  ScoringInput,
} from "../src/types/scoring";

const DRIVER_ID = "00000000-0000-4000-8000-000000000001";
const OTHER_DRIVER_ID = "00000000-0000-4000-8000-000000000002";
const TRIP_ID = "00000000-0000-4000-8000-000000000003";

const trip: ScoringInput = {
  trip_id: TRIP_ID,
  start_time: "2026-11-19T14:00:00Z",
  end_time: "2026-11-19T14:01:00Z",
  readings: [
    {
      recorded_at: "2026-11-19T14:00:30Z",
      latitude: 43.3601,
      longitude: -80.3127,
      speed_mps: 5,
    },
  ],
  motion_readings: [
    {
      recorded_at: "2026-11-19T14:00:30Z",
      accel_x: 0.12,
      accel_y: -0.05,
      accel_z: 0.98,
      unit: "g",
    },
  ],
};

function fixture(input: ScoringInput = structuredClone(trip)) {
  const state: {
    stored: DrivingScore | null;
    adapterCalls: number;
    saves: number;
  } = {
    stored: null,
    adapterCalls: 0,
    saves: 0,
  };

  const ownsTrip = (driverId: string, tripId: string) =>
    driverId === DRIVER_ID && tripId === TRIP_ID;

  const repository: ScoringRepository = {
    async findInput(driverId, tripId) {
      return {
        data: ownsTrip(driverId, tripId) ? input : null,
        error: null,
      };
    },

    async findScore(driverId, tripId) {
      return {
        data: ownsTrip(driverId, tripId) ? state.stored : null,
        error: null,
      };
    },

    async saveScore(driverId, score) {
      assert.equal(driverId, DRIVER_ID);
      assert.equal(score.trip_id, TRIP_ID);

      state.saves += 1;
      state.stored ??= { ...score };

      return { data: TRIP_ID, error: null };
    },
  };

  const mock = createMockScoringAdapter();

  const adapter: ScoringAdapter = {
    async score(input) {
      state.adapterCalls += 1;
      return mock.score(input);
    },
  };

  return {
    state,
    repository,
    adapter,
    service: createScoringService(repository, adapter),
  };
}

test("a valid owned trip receives a stored, clearly labelled mock score", async () => {
  const f = fixture();
  const score = await f.service.submit(DRIVER_ID, TRIP_ID);

  assert.equal(score.trip_id, TRIP_ID);
  assert.equal(score.value, 75);
  assert.equal(score.source, "mock");
  assert.ok(Number.isFinite(Date.parse(score.scored_at)));
  assert.deepEqual(score, f.state.stored);
  assert.equal(f.state.adapterCalls, 1);
  assert.equal(f.state.saves, 1);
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
        error instanceof ScoringError && error.status === 503,
    );

    assert.equal(f.state.saves, 0);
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

  f.adapter.score = createMockScoringAdapter().score;

  const score = await f.service.submit(DRIVER_ID, TRIP_ID);

  assert.equal(score.value, 75);
  assert.equal(f.state.saves, 1);
});

test("database failures do not expose internal details", async () => {
  const f = fixture();

  f.repository.saveScore = async () => ({
    data: null,
    error: { message: "Private database connection details" },
  });

  await assert.rejects(
    f.service.submit(DRIVER_ID, TRIP_ID),
    (error: unknown) =>
      error instanceof ScoringError &&
      error.status === 503 &&
      !error.message.includes("Private"),
  );
});