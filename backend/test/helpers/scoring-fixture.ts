import type { ScoringAttemptRepository } from "../../src/repositories/scoring-attempt-repository";
import type { ScoringRepository } from "../../src/repositories/scoring-repository";
import { createMockScoringAdapter } from "../../src/scoring/mock-scoring-adapter";
import { createScoringService } from "../../src/scoring/scoring-service";
import type {
  DrivingScore,
  ScoringAdapter,
  ScoringFailureCode,
  ScoringInput,
  ScoringStatus,
  ScoringSubmissionResult,
} from "../../src/types/scoring";

export const DRIVER_ID = "00000000-0000-4000-8000-000000000001";
export const OTHER_DRIVER_ID = "00000000-0000-4000-8000-000000000002";
export const TRIP_ID = "00000000-0000-4000-8000-000000000003";

export const trip: ScoringInput = {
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

export function completedScore(
  result: ScoringSubmissionResult,
): DrivingScore {
  if (result.scoring_status !== "completed") {
    throw new Error("Expected a completed score.");
  }

  return result.score;
}

export function fixture(input: ScoringInput = structuredClone(trip)) {
  const state: {
    stored: DrivingScore | null;
    status: ScoringStatus;
    attemptId: string | null;
    failureCode: ScoringFailureCode | null;
    adapterCalls: number;
    saves: number;
    claimCalls: number;
    failureCalls: number;
    failureWrites: number;
  } = {
    stored: null,
    status: "pending",
    attemptId: null,
    failureCode: null,
    adapterCalls: 0,
    saves: 0,
    claimCalls: 0,
    failureCalls: 0,
    failureWrites: 0,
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

    async saveScore() {
      throw new Error("Tracked scoring must use attempt completion.");
    },
  };

  const attempts: ScoringAttemptRepository = {
    async claim(driverId, tripId, attemptId) {
      state.claimCalls += 1;

      if (!ownsTrip(driverId, tripId)) {
        return { data: "not_found", error: null };
      }

      if (state.stored) {
        state.status = "completed";
        state.attemptId = null;
        state.failureCode = null;
        return { data: "completed", error: null };
      }

      if (state.status === "processing") {
        return { data: "processing", error: null };
      }

      if (state.status === "completed") {
        return { data: "inconsistent", error: null };
      }

      state.status = "processing";
      state.attemptId = attemptId;
      state.failureCode = null;

      return { data: "claimed", error: null };
    },

    async complete(driverId, attemptId, score) {
      if (!ownsTrip(driverId, score.trip_id)) {
        return { data: null, error: { message: "Trip not found." } };
      }

      if (state.stored) {
        return { data: TRIP_ID, error: null };
      }

      if (
        state.status !== "processing" ||
        state.attemptId !== attemptId
      ) {
        return { data: null, error: { message: "Stale attempt." } };
      }

      state.stored = { ...score };
      state.saves += 1;
      state.status = "completed";
      state.attemptId = null;
      state.failureCode = null;

      return { data: TRIP_ID, error: null };
    },

    async fail(driverId, tripId, attemptId, failureCode) {
      state.failureCalls += 1;

      if (
        !ownsTrip(driverId, tripId) ||
        state.status !== "processing" ||
        state.attemptId !== attemptId ||
        state.stored
      ) {
        return { data: false, error: null };
      }

      state.status = "failed";
      state.failureCode = failureCode;
      state.attemptId = null;
      state.failureWrites += 1;

      return { data: true, error: null };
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
    attempts,
    adapter,
    service: createScoringService(repository, adapter, attempts),
  };
}