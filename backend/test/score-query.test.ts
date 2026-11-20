import assert from "node:assert/strict";
import { once } from "node:events";
import { test, type TestContext } from "node:test";
import type { RequestHandler } from "express";
import { createApp } from "../src/app";
import type { ScoringRepository } from "../src/repositories/scoring-repository";
import type { TripRepository } from "../src/repositories/trip-repository";
import { createScoringQueryService } from "../src/scoring/score-query-service";
import type { DrivingScore } from "../src/types/scoring";
import type { CompletedTrip } from "../src/types/trip";

const DRIVER_ID = "00000000-0000-4000-8000-000000000001";
const OTHER_DRIVER_ID = "00000000-0000-4000-8000-000000000002";
const TRIP_ID = "00000000-0000-4000-8000-000000000003";

function fixture(status = "completed") {
  const state: {
    trip: CompletedTrip | null;
    score: DrivingScore | null;
    tripError: string | null;
    scoreError: string | null;
    tripReads: number;
    scoreReads: number;
  } = {
    trip: {
      trip_id: TRIP_ID,
      client_trip_id: null,
      start_time: "2026-11-19T14:00:00Z",
      end_time: "2026-11-19T14:01:00Z",
      scoring_status: status,
    },
    score: {
      trip_id: TRIP_ID,
      value: 75,
      source: "mock",
      scored_at: "2026-11-19T14:02:00Z",
    },
    tripError: null,
    scoreError: null,
    tripReads: 0,
    scoreReads: 0,
  };

  const trips: TripRepository = {
    async findCompleted(driverId, tripId) {
      state.tripReads += 1;

      if (state.tripError) {
        return {
          data: null,
          error: { message: state.tripError },
        };
      }

      return {
        data:
          driverId === DRIVER_ID && tripId === TRIP_ID
            ? state.trip
            : null,
        error: null,
      };
    },

    async listCompleted() {
      return { data: [], error: null };
    },

    async save() {
      throw new Error("Score retrieval must not save a trip.");
    },
  };

  const scores: Pick<ScoringRepository, "findScore"> = {
    async findScore(driverId, tripId) {
      state.scoreReads += 1;

      if (state.scoreError) {
        return {
          data: null,
          error: { message: state.scoreError },
        };
      }

      return {
        data:
          driverId === DRIVER_ID && tripId === TRIP_ID
            ? state.score
            : null,
        error: null,
      };
    },
  };

  return {
    state,
    trips,
    queryService: createScoringQueryService(trips, scores),
  };
}

// These fake tokens are only used by the local test server.
// Production still uses the real Supabase authentication middleware.
const authenticate: RequestHandler = (req, res, next) => {
  const authorization = req.get("authorization");

  if (authorization === "Bearer owner") {
    res.locals.userId = DRIVER_ID;
    next();
    return;
  }

  if (authorization === "Bearer other") {
    res.locals.userId = OTHER_DRIVER_ID;
    next();
    return;
  }

  res.status(401).json({ error: "Authentication required." });
};

async function startApi(
  t: TestContext,
  f: ReturnType<typeof fixture>,
): Promise<string> {
  const app = createApp({
    tripApiEnabled: true,
    tripRepository: f.trips,
    authenticate,
    scoringQueryService: f.queryService,
    // No submission service: reading scores must work independently.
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

function getScore(url: string, token = "owner") {
  return fetch(url, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    signal: AbortSignal.timeout(5000),
  });
}

test("GET returns the owned score when score submission is disabled", async (t) => {
  const f = fixture();
  const url = await startApi(t, f);

  const response = await getScore(url);

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    trip_id: TRIP_ID,
    scoring_status: "completed",
    score: f.state.score,
  });
});

for (const status of ["pending", "processing", "failed"]) {
  test(`GET returns a null score for ${status} scoring`, async (t) => {
    const f = fixture(status);
    const url = await startApi(t, f);

    const response = await getScore(url);

    assert.equal(response.status, 200);
        assert.deepEqual(await response.json(), {
      trip_id: TRIP_ID,
      scoring_status: status,
      score: null,
      ...(status === "failed"
        ? { failure_code: "scoring_failed" }
        : {}),
    });
    assert.equal(f.state.scoreReads, 0);
  });
}

test("GET rejects missing authentication before database reads", async (t) => {
  const f = fixture();
  const url = await startApi(t, f);

  const response = await getScore(url, "");

  assert.equal(response.status, 401);
  await response.json();
  assert.equal(f.state.tripReads, 0);
  assert.equal(f.state.scoreReads, 0);
});

test("GET rejects an invalid trip UUID before database reads", async (t) => {
  const f = fixture();
  const url = await startApi(t, f);

  const response = await getScore(url.replace(TRIP_ID, "invalid-id"));

  assert.equal(response.status, 400);
  await response.json();
  assert.equal(f.state.tripReads, 0);
});

test("GET hides another driver's trip without reading its score", async (t) => {
  const f = fixture();
  const url = await startApi(t, f);

  const response = await getScore(url, "other");

  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), {
    error: "Trip not found.",
  });
  assert.equal(f.state.scoreReads, 0);
});

test("GET returns 404 for a missing trip", async (t) => {
  const f = fixture();
  f.state.trip = null;
  const url = await startApi(t, f);

  const response = await getScore(url);

  assert.equal(response.status, 404);
  await response.json();
  assert.equal(f.state.scoreReads, 0);
});

test("GET does not claim completion when the stored score is missing", async (t) => {
  const f = fixture();
  f.state.score = null;
  const url = await startApi(t, f);

  const response = await getScore(url);

  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), {
    error: "Could not retrieve the driving score.",
  });
});

test("GET rejects an unknown scoring status", async (t) => {
  const f = fixture("unexpected");
  const url = await startApi(t, f);

  const response = await getScore(url);

  assert.equal(response.status, 503);
  await response.json();
  assert.equal(f.state.scoreReads, 0);
});

test("GET database failures return safe errors", async (t) => {
  for (const failure of ["tripError", "scoreError"] as const) {
    const f = fixture();
    f.state[failure] = "Private database connection details";
    const url = await startApi(t, f);

    const response = await getScore(url);

    assert.equal(response.status, 503);
    const body = JSON.stringify(await response.json());
    assert.equal(body.includes("Private"), false);
  }
});

test("GET rejects a malformed stored score", async (t) => {
  const f = fixture();

  if (!f.state.score) {
    throw new Error("Test fixture needs a score.");
  }

  f.state.score.value = Number.NaN;
  const url = await startApi(t, f);

  const response = await getScore(url);

  assert.equal(response.status, 503);
  await response.json();
});