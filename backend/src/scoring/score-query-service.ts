import type { ScoringRepository } from "../repositories/scoring-repository";
import type { TripRepository } from "../repositories/trip-repository";
import type { TripScoreResponse } from "../types/scoring";
import { isValidScore, ScoringError } from "./scoring-service";

export type ScoringQueryService = {
  get(driverId: string, tripId: string): Promise<TripScoreResponse>;
};

export function createScoringQueryService(
  trips: Pick<TripRepository, "findCompleted">,
  scores: Pick<ScoringRepository, "findScore">,
): ScoringQueryService {
  return {
    async get(driverId, tripId) {
      // The repository checks that this completed trip belongs to the driver.
      const tripResult = await trips.findCompleted(driverId, tripId);

      if (tripResult.error) {
        throw new ScoringError(503, "Could not retrieve the trip.");
      }

      if (!tripResult.data) {
        throw new ScoringError(404, "Trip not found.");
      }

      const trip = tripResult.data;
      const status = trip.scoring_status;

      if (
        status === "pending" ||
        status === "processing" ||
        status === "failed"
      ) {
        return {
          trip_id: trip.trip_id,
          scoring_status: status,
          score: null,
        };
      }

      if (status !== "completed") {
        throw new ScoringError(503, "The trip scoring status is invalid.");
      }

      const scoreResult = await scores.findScore(driverId, trip.trip_id);

      if (
        scoreResult.error ||
        !isValidScore(scoreResult.data, trip.trip_id)
      ) {
        throw new ScoringError(503, "Could not retrieve the driving score.");
      }

      return {
        trip_id: trip.trip_id,
        scoring_status: "completed",
        score: scoreResult.data,
      };
    },
  };
}