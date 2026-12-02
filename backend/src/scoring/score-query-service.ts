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
      const tripResult = await trips.findCompleted(driverId, tripId, false);

      if (tripResult.error) {
        throw new ScoringError(503, "Could not retrieve the trip.");
      }

      if (!tripResult.data) {
        throw new ScoringError(404, "Trip not found.");
      }

      const trip = tripResult.data;
      const status = trip.scoring_status;

      if (status === "pending" || status === "processing") {
        return {
          trip_id: trip.trip_id,
          scoring_status: status,
          score: null,
        };
      }

      if (status === "failed") {
        return {
          trip_id: trip.trip_id,
          scoring_status: "failed",
          score: null,
          failure_code: trip.scoring_failure_code ?? "scoring_failed",
        };
      }

      if (status !== "completed" && status !== "insufficient_data") {
        throw new ScoringError(503, "The trip scoring status is invalid.");
      }

      const scoreResult = await scores.findScore(driverId, trip.trip_id);

      if (
        scoreResult.error ||
        !isValidScore(scoreResult.data, trip.trip_id)
      ) {
        throw new ScoringError(503, "Could not retrieve the driving score.");
      }

      const score = scoreResult.data;
      if (score.source === "rule_based" && score.details.status === "insufficient_data") {
        if (status !== "insufficient_data") throw new ScoringError(503, "The trip scoring state is inconsistent.");
        return { trip_id: trip.trip_id, scoring_status: "insufficient_data", score: null, assessment: score };
      }
      if (status === "insufficient_data") throw new ScoringError(503, "The trip scoring state is inconsistent.");
      return {
        trip_id: trip.trip_id,
        scoring_status: "completed",
        score: scoreResult.data,
      };
    },
  };
}
