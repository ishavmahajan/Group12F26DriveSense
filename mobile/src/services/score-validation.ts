import type { TripScore } from '@/types/trip';

export function isTripScore(value: unknown, tripId: string): value is TripScore {
  if (!value || typeof value !== 'object') return false;
  const result = value as Record<string, unknown>;
  if (
    result.trip_id !== tripId ||
    !['pending', 'processing', 'completed', 'failed'].includes(String(result.scoring_status))
  ) {
    return false;
  }
  if (result.scoring_status !== 'completed') return result.score === null;
  if (!result.score || typeof result.score !== 'object') return false;
  const score = result.score as Record<string, unknown>;
  return (
    score.trip_id === tripId &&
    typeof score.value === 'number' &&
    Number.isFinite(score.value) &&
    score.value >= 0 &&
    score.value <= 100 &&
    (score.source === 'mock' || score.source === 'external') &&
    typeof score.scored_at === 'string'
  );
}
