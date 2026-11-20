import type { ScoringRepository } from "../repositories/scoring-repository";
import type { DrivingScore, ScoringAdapter } from "../types/scoring";
import { validateScoringInput } from "../validation/scoring-validation";

export class ScoringError extends Error {
  constructor(
    public readonly status: 400 | 404 | 503,
    message: string,
  ) {
    super(message);
    this.name = "ScoringError";
  }
}

export type ScoringService = {
  submit(driverId: string, tripId: string): Promise<DrivingScore>;
};

export function isValidScore(
  value: unknown,
  tripId: string,
): value is DrivingScore {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }

  const score = value as Record<string, unknown>;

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

export function createScoringService(
  repository: ScoringRepository,
  adapter: ScoringAdapter,
): ScoringService {
  // Share simultaneous requests for the same driver and trip.
  // This protects one backend process. Distributed retries belong to #73.
  const inFlight = new Map<string, Promise<DrivingScore>>();

  async function submitOnce(
    driverId: string,
    tripId: string,
  ): Promise<DrivingScore> {
    const existing = await repository.findScore(driverId, tripId);

    if (existing.error) {
      throw new ScoringError(503, "Could not retrieve the driving score.");
    }

    if (existing.data) {
      if (!isValidScore(existing.data, tripId)) {
        throw new ScoringError(503, "The stored driving score is invalid.");
      }

      return existing.data;
    }

    const savedTrip = await repository.findInput(driverId, tripId);

    if (savedTrip.error) {
      throw new ScoringError(503, "Could not load the trip for scoring.");
    }

    if (!savedTrip.data) {
      throw new ScoringError(404, "Trip not found.");
    }

    const validation = validateScoringInput(savedTrip.data);

    if (!validation.ok) {
      throw new ScoringError(400, validation.error);
    }

    let score: DrivingScore;

    try {
      score = await adapter.score(validation.trip);
    } catch {
      throw new ScoringError(503, "Could not score the trip.");
    }

    if (!isValidScore(score, tripId)) {
      throw new ScoringError(503, "The scoring service returned an invalid result.");
    }

    const saved = await repository.saveScore(driverId, score);

    if (saved.error || !saved.data) {
      throw new ScoringError(503, "Could not save the driving score.");
    }

    // Return the stored result, including when another request saved first.
    const stored = await repository.findScore(driverId, tripId);

    if (stored.error || !isValidScore(stored.data, tripId)) {
      throw new ScoringError(503, "Could not retrieve the saved driving score.");
    }

    return stored.data;
  }

  return {
    submit(driverId, tripId) {
      const key = `${driverId}:${tripId}`.toLowerCase();
      const pending = inFlight.get(key);

      if (pending) {
        return pending;
      }

      const request = submitOnce(driverId, tripId).finally(() => {
        inFlight.delete(key);
      });

      inFlight.set(key, request);
      return request;
    },
  };
}