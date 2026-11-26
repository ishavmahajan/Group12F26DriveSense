import type { SupabaseClient } from "@supabase/supabase-js";
import type { DatabaseResult } from "./scoring-repository";
import type { ScoringFailureCode } from "../types/scoring";

export type ScoringJob = { driver_id: string; trip_id: string; attempt_id: string };
export type JobRequest = "queued" | "processing" | "not_found" | "conflict" | "cooldown";
export type ScoringJobRepository = {
  claim(leaseId: string): Promise<DatabaseResult<ScoringJob>>;
  finish(job: ScoringJob, failureCode: ScoringFailureCode | null): Promise<DatabaseResult<boolean>>;
  request(driverId: string, tripId: string, action: "retry" | "rescore"): Promise<DatabaseResult<JobRequest>>;
};

export function createScoringJobRepository(client: SupabaseClient): ScoringJobRepository {
  return {
    async claim(leaseId) { return client.rpc("claim_scoring_job", { p_lease_id: leaseId }); },
    async finish(job, failureCode) { return client.rpc("finish_scoring_job", {
      p_trip_id: job.trip_id, p_lease_id: job.attempt_id, p_failure_code: failureCode,
    }); },
    async request(driverId, tripId, action) { return client.rpc("request_scoring_job", {
      p_driver_id: driverId, p_trip_id: tripId, p_action: action,
    }); },
  };
}
