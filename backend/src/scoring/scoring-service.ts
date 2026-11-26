import { isRuleBasedScore } from "../validation/rule-based-score-validation";
import { randomUUID } from "node:crypto";
import type { ScoringAttemptRepository } from "../repositories/scoring-attempt-repository";
import type { ScoringRepository } from "../repositories/scoring-repository";
import type {
  DrivingScore,
  ScoringAdapter,
  ScoringFailureCode,
  ScoringSubmissionResult,
} from "../types/scoring";
import { validateScoringInput } from "../validation/scoring-validation";
import { ScoringProviderError } from "./scoring-provider-error";

export class ScoringError extends Error {
  constructor(
    public readonly status: 400 | 404 | 503,
    message: string,
    public readonly failureCode?: ScoringFailureCode,
  ) {
    super(message);
    this.name = "ScoringError";
  }
}

export type ScoringService = {
  submit(
    driverId: string,
    tripId: string,
  ): Promise<ScoringSubmissionResult>;
};

export function isValidScore(
  value: unknown,
  tripId: string,
): value is DrivingScore {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }

  const score = value as Record<string, unknown>;
  if (score.source === "rule_based") return isRuleBasedScore(value, tripId);

  return (
    typeof score.trip_id === "string" &&
    score.trip_id.toLowerCase() === tripId.toLowerCase() &&
    typeof score.value === "number" &&
    Number.isFinite(score.value) &&
    score.value >= 0 &&
    score.value <= 100 &&
    (score.source === "mock" || score.source === "external") &&
    typeof score.scored_at === "string" &&
    Number.isFinite(Date.parse(score.scored_at))
  );
}

function safeScoringError(error: unknown): ScoringError {
  if (error instanceof ScoringError) {
    return error;
  }

  if (error instanceof ScoringProviderError) {
    return new ScoringError(
      503,
      "Could not score the trip.",
      error.code,
    );
  }

  return new ScoringError(
    503,
    "Could not score the trip.",
    "scoring_failed",
  );
}

export function createScoringService(
  repository: ScoringRepository,
  adapter: ScoringAdapter,
  attempts: ScoringAttemptRepository,
  requiredRuleVersion?: string,
): ScoringService & {
  // Backend worker only: the database has already claimed this exact token.
  runClaimed(driverId: string, tripId: string, attemptId: string): Promise<ScoringSubmissionResult>;
} {
  const inFlight = new Map<
    string,
    Promise<ScoringSubmissionResult>
  >();

  async function completedResult(
    driverId: string,
    tripId: string,
  ): Promise<ScoringSubmissionResult> {
    const stored = await repository.findScore(driverId, tripId);

    if (stored.error || !isValidScore(stored.data, tripId)) {
      throw new ScoringError(
        503,
        "Could not retrieve the driving score.",
        "storage_error",
      );
    }

    if (requiredRuleVersion && (stored.data.source !== "rule_based" || stored.data.details.rule_version !== requiredRuleVersion)) {
      throw new ScoringError(503, "This trip has a demo or older score. A controlled rescore is required.");
    }
    if (stored.data.source === "rule_based" && stored.data.details.status === "insufficient_data") {
      return { trip_id: stored.data.trip_id, scoring_status: "insufficient_data", score: null, assessment: stored.data };
    }
    return {
      trip_id: stored.data.trip_id,
      scoring_status: "completed",
      score: stored.data,
    };
  }

  async function submitOnce(
    driverId: string,
    tripId: string,
    claimedAttemptId?: string,
  ): Promise<ScoringSubmissionResult> {
    const attemptId = claimedAttemptId ?? randomUUID();
    const claim = claimedAttemptId
      ? { data: "claimed", error: null }
      : await attempts.claim(driverId, tripId, attemptId);

    if (claim.error) {
      throw new ScoringError(
        503,
        "Could not start scoring.",
        "storage_error",
      );
    }

    switch (claim.data) {
      case "not_found":
        throw new ScoringError(404, "Trip not found.");

      case "processing":
        return {
          trip_id: tripId,
          scoring_status: "processing",
          score: null,
        };

      case "completed":
        return completedResult(driverId, tripId);

      case "claimed":
        break;

      default:
        throw new ScoringError(
          503,
          "The trip scoring state could not be verified.",
        );
    }

    try {
      const savedTrip = await repository.findInput(driverId, tripId);

      if (savedTrip.error) {
        throw new ScoringError(
          503,
          "Could not load the trip for scoring.",
          "storage_error",
        );
      }

      if (!savedTrip.data) {
        throw new ScoringError(404, "Trip not found.");
      }

      const validation = validateScoringInput(savedTrip.data, !!requiredRuleVersion);

      if (!validation.ok) {
        throw new ScoringError(
          400,
          validation.error,
          "invalid_input",
        );
      }

      const score = await adapter.score(validation.trip);

      if (!isValidScore(score, tripId) || (requiredRuleVersion &&
        (score.source !== "rule_based" || score.details.rule_version !== requiredRuleVersion))) {
        throw new ScoringError(
          503,
          "The scoring service returned an invalid result.",
          "invalid_response",
        );
      }

      const completed = await attempts.complete(
        driverId,
        attemptId,
        score,
      );

      if (completed.error || !completed.data) {
        throw new ScoringError(
          503,
          "Could not save the driving score.",
          "storage_error",
        );
      }

      return await completedResult(driverId, tripId);
    } catch (error) {
      const failure = safeScoringError(error);

      try {
        const recorded = await attempts.fail(
          driverId,
          tripId,
          attemptId,
          failure.failureCode ?? "scoring_failed",
        );

        if (recorded.error) {
          throw new Error("Failure status could not be recorded.");
        }

        // false means this attempt no longer owns the trip, or a score
        // already exists. The database leaves that newer state untouched.
      } catch {
        throw new ScoringError(
          503,
          "Scoring failed and its status could not be recorded.",
          "storage_error",
        );
      }

      throw failure;
    }
  }

  return {
    runClaimed(driverId, tripId, attemptId) {
      return submitOnce(driverId, tripId, attemptId);
    },
    submit(driverId, tripId) {
      const normalizedDriverId = driverId.toLowerCase();
      const normalizedTripId = tripId.toLowerCase();
      const key = `${normalizedDriverId}:${normalizedTripId}`;

      const pending = inFlight.get(key);

      if (pending) {
        return pending;
      }

      const request = submitOnce(
        normalizedDriverId,
        normalizedTripId,
      ).finally(() => {
        inFlight.delete(key);
      });

      inFlight.set(key, request);
      return request;
    },
  };
}
