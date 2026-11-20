import assert from "node:assert/strict";
import { test } from "node:test";
import { createRetryingScoringAdapter } from "../src/scoring/retrying-scoring-adapter";
import { ScoringProviderError } from "../src/scoring/scoring-provider-error";
import type {
  DrivingScore,
  ScoringAdapter,
  ScoringInput,
} from "../src/types/scoring";

const trip: ScoringInput = {
  trip_id: "00000000-0000-4000-8000-000000000003",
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
  motion_readings: [],
};

const score: DrivingScore = {
  trip_id: trip.trip_id,
  value: 75,
  source: "mock",
  scored_at: "2026-11-19T14:02:00Z",
};

test("successful scoring runs once without waiting", async () => {
  let calls = 0;
  const delays: number[] = [];

  const adapter: ScoringAdapter = {
    async score(input) {
      calls += 1;
      assert.deepEqual(input, trip);
      return score;
    },
  };

  const retrying = createRetryingScoringAdapter(adapter, async (delay) => {
    delays.push(delay);
  });

  assert.deepEqual(await retrying.score(trip), score);
  assert.equal(calls, 1);
  assert.deepEqual(delays, []);
});

test("temporary failures retry with increasing delays", async () => {
  let calls = 0;
  const delays: number[] = [];

  const adapter: ScoringAdapter = {
    async score() {
      calls += 1;

      if (calls === 1) {
        throw new ScoringProviderError("timeout", "Request timed out");
      }

      if (calls === 2) {
        throw new ScoringProviderError(
          "service_unavailable",
          "Provider unavailable",
        );
      }

      return score;
    },
  };

  const retrying = createRetryingScoringAdapter(adapter, async (delay) => {
    delays.push(delay);
  });

  assert.deepEqual(await retrying.score(trip), score);
  assert.equal(calls, 3);
  assert.deepEqual(delays, [500, 1000]);
});

test("rate limiting stops after three attempts", async () => {
  let calls = 0;
  const delays: number[] = [];
  const failure = new ScoringProviderError(
    "rate_limited",
    "Too many requests",
  );

  const retrying = createRetryingScoringAdapter(
    {
      async score() {
        calls += 1;
        throw failure;
      },
    },
    async (delay) => {
      delays.push(delay);
    },
  );

  await assert.rejects(
    retrying.score(trip),
    (error: unknown) => error === failure,
  );

  assert.equal(calls, 3);
  assert.deepEqual(delays, [500, 1000]);
});

test("invalid input and invalid responses are not retried", async () => {
  for (const code of ["invalid_input", "invalid_response"] as const) {
    let calls = 0;
    const delays: number[] = [];
    const failure = new ScoringProviderError(code, "Permanent failure");

    const retrying = createRetryingScoringAdapter(
      {
        async score() {
          calls += 1;
          throw failure;
        },
      },
      async (delay) => {
        delays.push(delay);
      },
    );

    await assert.rejects(
      retrying.score(trip),
      (error: unknown) => error === failure,
    );

    assert.equal(calls, 1);
    assert.deepEqual(delays, []);
  }
});

test("unknown errors are not retried", async () => {
  let calls = 0;
  const delays: number[] = [];
  const failure = new Error("Unexpected adapter error");

  const retrying = createRetryingScoringAdapter(
    {
      async score() {
        calls += 1;
        throw failure;
      },
    },
    async (delay) => {
      delays.push(delay);
    },
  );

  await assert.rejects(
    retrying.score(trip),
    (error: unknown) => error === failure,
  );

  assert.equal(calls, 1);
  assert.deepEqual(delays, []);
});

test("another attempt cannot start before the retry delay finishes", async () => {
  let calls = 0;
  let release!: () => void;
  let notifyWaiting!: () => void;

  const pause = new Promise<void>((resolve) => {
    release = resolve;
  });

  const waiting = new Promise<void>((resolve) => {
    notifyWaiting = resolve;
  });

  const retrying = createRetryingScoringAdapter(
    {
      async score() {
        calls += 1;

        if (calls === 1) {
          throw new ScoringProviderError("timeout", "Request timed out");
        }

        return score;
      },
    },
    async () => {
      notifyWaiting();
      await pause;
    },
  );

  const result = retrying.score(trip);

  await waiting;
  assert.equal(calls, 1);

  release();

  assert.deepEqual(await result, score);
  assert.equal(calls, 2);
});