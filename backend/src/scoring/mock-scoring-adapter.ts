import type {
  DrivingScore,
  ScoringAdapter,
  ScoringInput,
} from "../types/scoring";

export function createMockScoringAdapter(): ScoringAdapter {
  return {
    async score(trip: ScoringInput): Promise<DrivingScore> {
      if (trip.readings.length === 0) {
        throw new Error("GPS readings are required for mock scoring.");
      }

      return {
        trip_id: trip.trip_id,
        value: 75,
        source: "mock",
        scored_at: new Date().toISOString(),
      };
    },
  };
}