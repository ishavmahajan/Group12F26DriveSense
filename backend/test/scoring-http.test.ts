import assert from "node:assert/strict";
import { once } from "node:events";
import { test, type TestContext } from "node:test";
import type { RequestHandler } from "express";
import { createApp } from "../src/app";
import type { TripRepository } from "../src/repositories/trip-repository";
import { createMockScoringAdapter } from "../src/scoring/mock-scoring-adapter";
import { createRetryingScoringAdapter } from "../src/scoring/retrying-scoring-adapter";
import { createScoringQueryService } from "../src/scoring/score-query-service";
import { ScoringProviderError } from "../src/scoring/scoring-provider-error";
import {
  DRIVER_ID,
  fixture,
  OTHER_DRIVER_ID,
  TRIP_ID,
  trip,
} from "./helpers/scoring-fixture";

// Fake tokens for the local test server only.
const authenticate: RequestHandler = (req, res, next) => {
  const token = req.get("authorization");
  if (token === "Bearer owner" || token === "Bearer other") {
    res.locals.userId = token === "Bearer owner" ? DRIVER_ID : OTHER_DRIVER_ID;
    next();
    return;
  }
  res.status(401).json({ error: "Authentication required." });
};

async function startApi(
  t: TestContext,
  f: ReturnType<typeof fixture>,
  scoringEnabled = true,
): Promise<string> {
  const trips: TripRepository = {
    async findCompleted(driverId, tripId) {
      if (driverId !== DRIVER_ID || tripId !== TRIP_ID) {
        return { data: null, error: null };
      }
      return {
        data: {
          trip_id: TRIP_ID,
          client_trip_id: null,
          start_time: trip.start_time,
          end_time: trip.end_time,
          scoring_status: f.state.status,
          scoring_failure_code: f.state.failureCode,
        },
        error: null,
      };
    },
    async listCompleted() {
      throw new Error("Scoring must not list trips.");
    },
    async save() {
      throw new Error("Scoring must not create a trip.");
    },
  };
  const app = createApp({
    tripApiEnabled: true,
    tripRepository: trips,
    authenticate,
    scoringService: scoringEnabled ? f.service : undefined,
    scoringQueryService: createScoringQueryService(trips, f.repository),
  });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => {
      server.close((error) => {
        if (error) reject(error);
        else resolve();
      });
    });
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Test server did not receive a port.");
  }
  return `http://127.0.0.1:${address.port}/trips/${TRIP_ID}/score`;
}

function request(
  url: string,
  options: {
    method?: "GET" | "POST";
    token?: string;
    body?: unknown;
  } = {},
) {
  const headers: Record<string, string> = {};
  const token = options.token ?? "owner";
  if (token) headers.Authorization = `Bearer ${token}`;
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  return fetch(url, {
    method: options.method ?? "POST",
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    signal: AbortSignal.timeout(5000),
  });
}

test("POST scoring requires authentication before claiming work", async (t) => {
  const f = fixture();
  const url = await startApi(t, f);
  const response = await request(url, { token: "" });
  assert.equal(response.status, 401);
  await response.json();
  assert.equal(f.state.claimCalls, 0);
  assert.equal(f.state.adapterCalls, 0);
});

test("POST scoring rejects an invalid UUID before claiming work", async (t) => {
  const f = fixture();
  const url = await startApi(t, f);
  const response = await request(url.replace(TRIP_ID, "invalid-id"));
  assert.equal(response.status, 400);
  await response.json();
  assert.equal(f.state.claimCalls, 0);
});

test("POST scoring hides a trip owned by another account", async (t) => {
  const f = fixture();
  const url = await startApi(t, f);
  const response = await request(url, { token: "other" });
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: "Trip not found." });
  assert.equal(f.state.adapterCalls, 0);
  assert.equal(f.state.saves, 0);
});

test("POST scoring ignores caller-supplied driver and score values", async (t) => {
  const f = fixture();
  const url = await startApi(t, f);
  const response = await request(url, {
    body: { driver_id: OTHER_DRIVER_ID, value: 100, source: "external" },
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    trip_id: TRIP_ID,
    scoring_status: "completed",
    score: f.state.stored,
  });
  assert.equal(f.state.stored?.value, 75);
  assert.equal(f.state.stored?.source, "mock");
  assert.equal(f.state.saves, 1);
});

test("POST scoring returns 202 when another attempt owns the trip", async (t) => {
  const f = fixture();
  const owner = "00000000-0000-4000-8000-000000000004";
  f.state.status = "processing";
  f.state.attemptId = owner;
  const url = await startApi(t, f);
  const response = await request(url);
  assert.equal(response.status, 202);
  assert.deepEqual(await response.json(), {
    trip_id: TRIP_ID,
    scoring_status: "processing",
    score: null,
  });
  assert.equal(f.state.attemptId, owner);
  assert.equal(f.state.adapterCalls, 0);
  assert.equal(f.state.failureWrites, 0);
});

test("exhausted retries return safe 503 details and GET reports the saved failure", async (t) => {
  const f = fixture();
  let calls = 0;
  f.adapter.score = createRetryingScoringAdapter(
    {
      async score() {
        calls += 1;
        throw new ScoringProviderError("rate_limited", "PRIVATE_PROVIDER_DETAILS");
      },
    },
    async () => {},
  ).score;
  const url = await startApi(t, f);
  const response = await request(url);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), {
    error: "Could not score the trip.",
    failure_code: "rate_limited",
  });
  const retrieved = await request(url, { method: "GET" });
  assert.equal(retrieved.status, 200);
  assert.deepEqual(await retrieved.json(), {
    trip_id: TRIP_ID,
    scoring_status: "failed",
    score: null,
    failure_code: "rate_limited",
  });
  assert.equal(calls, 3);
  assert.equal(f.state.failureWrites, 1);
  assert.equal(f.state.saves, 0);
});

test("invalid GPS input returns 400 and GET reports invalid_input", async (t) => {
  const input = structuredClone(trip);
  input.readings = [];
  const f = fixture(input);
  const url = await startApi(t, f);
  const response = await request(url);
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), {
    error: "At least one GPS reading is required for scoring.",
    failure_code: "invalid_input",
  });
  const retrieved = await request(url, { method: "GET" });
  assert.equal(retrieved.status, 200);
  assert.deepEqual(await retrieved.json(), {
    trip_id: TRIP_ID,
    scoring_status: "failed",
    score: null,
    failure_code: "invalid_input",
  });
  assert.equal(f.state.adapterCalls, 0);
});

test("invalid provider output returns 503 and is never saved", async (t) => {
  const f = fixture();
  const mock = createMockScoringAdapter();
  let calls = 0;
  f.adapter.score = async (input) => {
    calls += 1;
    return { ...(await mock.score(input)), value: 101 };
  };
  const url = await startApi(t, f);
  const response = await request(url);
  assert.equal(response.status, 503);
  const body = await response.json();
  assert.equal(body.failure_code, "invalid_response");
  assert.equal(calls, 1);
  assert.equal(f.state.saves, 0);
});

test("unexpected provider errors return a safe generic response", async (t) => {
  const f = fixture();
  f.adapter.score = async () => {
    throw new Error("PRIVATE_INTERNAL_DETAILS");
  };
  const url = await startApi(t, f);
  const response = await request(url);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), {
    error: "Could not score the trip.",
    failure_code: "scoring_failed",
  });
});

test("disabled submission returns 503 while GET remains available", async (t) => {
  const f = fixture();
  const url = await startApi(t, f, false);
  const response = await request(url);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: "Scoring is not enabled." });
  const retrieved = await request(url, { method: "GET" });
  assert.equal(retrieved.status, 200);
  assert.deepEqual(await retrieved.json(), {
    trip_id: TRIP_ID,
    scoring_status: "pending",
    score: null,
  });
  assert.equal(f.state.claimCalls, 0);
});
