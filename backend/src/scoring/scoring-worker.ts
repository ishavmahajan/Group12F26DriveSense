import { randomUUID } from "node:crypto";
import type { ScoringJobRepository } from "../repositories/scoring-job-repository";
import type { ScoringSubmissionResult, ScoringFailureCode } from "../types/scoring";
import { ScoringError } from "./scoring-service";

type ClaimedScoring = {
  runClaimed(driverId: string, tripId: string, attemptId: string): Promise<ScoringSubmissionResult>;
};

type WorkerFailureStage = "claim" | "finish";

export function automaticScoringEnabled(mode: string, env = process.env): boolean {
  if (env.AUTO_SCORING_ENABLED === undefined || env.AUTO_SCORING_ENABLED === "false") return false;
  if (env.AUTO_SCORING_ENABLED !== "true" || mode !== "rule_based") {
    throw new Error("AUTO_SCORING_ENABLED requires true/false and rule_based scoring mode.");
  }
  return true;
}

export function createScoringWorker(jobs: ScoringJobRepository, service: ClaimedScoring,
  reportError: (stage: WorkerFailureStage) => void =
    (stage) => console.error(`Automatic scoring worker could not ${stage} a job.`)) {
  let running = false;
  let stopping = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  async function runOnce(): Promise<boolean> {
    if (running || stopping) return false;
    running = true;
    let stage: WorkerFailureStage = "claim";
    try {
      const claim = await jobs.claim(randomUUID());
      if (claim.error) throw new Error("Claim failed");
      if (!claim.data) return false;
      const job = claim.data;
      let failureCode: ScoringFailureCode | null = null;
      try {
        await service.runClaimed(job.driver_id, job.trip_id, job.attempt_id);
      } catch (error) {
        failureCode = error instanceof ScoringError ? error.failureCode ?? "scoring_failed" : "scoring_failed";
      }
      stage = "finish";
      const finished = await jobs.finish(job, failureCode);
      if (finished.error) throw new Error("Finish failed");
      return true;
    } catch {
      // No raw errors, request URLs, coordinates or credentials in logs. A failed
      // finish is recovered from the durable lease, including after process exit.
      reportError(stage);
      return false;
    } finally { running = false; }
  }

  function start() {
    if (timer || stopping) return;
    const poll = async () => {
      await runOnce();
      if (!stopping) { timer = setTimeout(poll, 5000); timer.unref(); }
    };
    // No overlapping runs or immediate error loops. Polling works after restart
    // without relying on an HTTP callback or an authenticated phone session.
    timer = setTimeout(poll, 0); timer.unref();
  }
  return { runOnce, start, stop() { stopping = true; if (timer) clearTimeout(timer); } };
}
