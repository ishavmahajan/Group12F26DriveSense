import type { SupabaseClient } from "@supabase/supabase-js";
import type { ScoringProviderErrorCode } from "../scoring/scoring-provider-error";
import type { DrivingScore } from "../types/scoring";
import type { DatabaseResult } from "./scoring-repository";

export type ScoringClaimStatus =
  | "claimed"
  | "processing"
  | "completed"
  | "not_found"
  | "inconsistent";

export type ScoringFailureCode =
  | ScoringProviderErrorCode
  | "storage_error"
  | "scoring_failed";

export type ScoringAttemptRepository = {
  claim(
    driverId: string,
    tripId: string,
    attemptId: string,
  ): Promise<DatabaseResult<ScoringClaimStatus>>;

  complete(
    driverId: string,
    attemptId: string,
    score: DrivingScore,
  ): Promise<DatabaseResult<string>>;

  fail(
    driverId: string,
    tripId: string,
    attemptId: string,
    failureCode: ScoringFailureCode,
  ): Promise<DatabaseResult<boolean>>;
};

export function createScoringAttemptRepository(
  client: SupabaseClient,
): ScoringAttemptRepository {
  return {
    async claim(driverId, tripId, attemptId) {
      return client.rpc("claim_trip_scoring", {
        p_driver_id: driverId,
        p_trip_id: tripId,
        p_attempt_id: attemptId,
      });
    },

    async complete(driverId, attemptId, score) {
      if (score.source === "rule_based") return client.rpc("complete_rule_based_assessment", {
        p_driver_id: driverId, p_trip_id: score.trip_id, p_attempt_id: attemptId,
        p_value: score.value, p_scored_at: score.scored_at, p_details: score.details,
      });
      return client.rpc("complete_trip_scoring", {
        p_driver_id: driverId,
        p_trip_id: score.trip_id,
        p_attempt_id: attemptId,
        p_value: score.value,
        p_source: score.source,
        p_scored_at: score.scored_at,
      });
    },

    async fail(driverId, tripId, attemptId, failureCode) {
      return client.rpc("fail_trip_scoring", {
        p_driver_id: driverId,
        p_trip_id: tripId,
        p_attempt_id: attemptId,
        p_failure_code: failureCode,
      });
    },
  };
}
