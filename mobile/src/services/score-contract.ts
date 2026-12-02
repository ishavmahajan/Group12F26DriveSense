export type ScoreFailure = 'timeout' | 'rate_limited' | 'service_unavailable' | 'storage_error' |
  'invalid_input' | 'invalid_response' | 'scoring_failed';
export const retryableScoreFailures: readonly string[] = ['timeout', 'rate_limited', 'service_unavailable', 'storage_error'];
export const gpsDrivingRuleVersion = 'rules-v4-gps-speeding';
const failures: readonly string[] = [...retryableScoreFailures, 'invalid_input', 'invalid_response', 'scoring_failed'];
export const assessmentReasons: Record<string, string> = {
  trip_too_short: 'Record at least one minute of driving.',
  distance_too_short: 'There is not enough usable driving distance.',
  gps_coverage_low: 'Too much GPS data is missing or inaccurate.',
  motion_coverage_low: 'Too much verified motion data is missing.',
  road_limit_coverage_low: 'Speed limits were unavailable for too much of the drive.',
  motion_preparation_required: 'Motion calibration and direction verification are required.',
};
export type ScoreEvent = {
  type: 'harsh_acceleration' | 'harsh_braking' | 'speeding'; start_time: string; end_time: string;
  evidence?: 'confirmed' | 'uncertain';
};
export type AssessmentDetails = {
  engine_version: string; rule_version: string; status: 'sufficient' | 'insufficient_data'; reasons: string[];
  deductions: { acceleration: number; braking: number; speeding: number; total: number };
  coverage: { distance_km: number; gps_fraction: number; motion_fraction: number | null; road_limit_fraction: number | null };
  events: ScoreEvent[];
  gps_smoothness?: { acceleration_events: number; braking_events: number };
};
export type SavedScore = {
  trip_id: string; value: number | null; source: 'rule_based' | 'mock' | 'external'; scored_at: string;
  details?: AssessmentDetails;
};
export type TripScore =
  | { trip_id: string; scoring_status: 'pending' | 'processing'; score: null }
  | { trip_id: string; scoring_status: 'failed'; score: null; failure_code?: ScoreFailure }
  | { trip_id: string; scoring_status: 'completed'; score: SavedScore }
  | { trip_id: string; scoring_status: 'insufficient_data'; score: null; assessment: SavedScore & { details: AssessmentDetails } };

const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const nonnegative = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const fraction = (v: unknown) => nonnegative(v) && v <= 1;
const date = (v: unknown): v is string => typeof v === 'string' && Number.isFinite(Date.parse(v));
const version = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 100;
export const validTripId = (id: string) => /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(id);

function validDetails(v: unknown, sufficient: boolean): v is AssessmentDetails {
  if (!object(v) || !version(v.engine_version) || !version(v.rule_version) ||
    v.status !== (sufficient ? 'sufficient' : 'insufficient_data') || !Array.isArray(v.reasons) ||
    v.reasons.length > 20 || !v.reasons.every(reason => typeof reason === 'string' && reason.length <= 100) ||
    (sufficient ? v.reasons.length !== 0 : v.reasons.length === 0)) return false;
  const gps = v.gps_smoothness;
  if (gps !== undefined && (!sufficient || !['rules-v2-gps-fallback', 'rules-v3-gps-70', gpsDrivingRuleVersion].includes(v.rule_version) || !object(gps) ||
    !nonnegative(gps.acceleration_events) || !Number.isSafeInteger(gps.acceleration_events) ||
    !nonnegative(gps.braking_events) || !Number.isSafeInteger(gps.braking_events))) return false;
  const d = v.deductions, c = v.coverage;
  return object(d) && ['acceleration', 'braking', 'speeding', 'total'].every(key => nonnegative(d[key])) &&
    Math.abs((d.acceleration as number) + (d.braking as number) + (d.speeding as number) - (d.total as number)) < 0.000001 &&
    object(c) && nonnegative(c.distance_km) && fraction(c.gps_fraction) &&
    (c.motion_fraction === null || fraction(c.motion_fraction)) &&
    (c.road_limit_fraction === null || fraction(c.road_limit_fraction)) &&
    Array.isArray(v.events) && v.events.length <= 10000 && v.events.every(event => object(event) &&
      ['harsh_acceleration', 'harsh_braking', 'speeding'].includes(String(event.type)) &&
      date(event.start_time) && date(event.end_time) && Date.parse(event.end_time) >= Date.parse(event.start_time) &&
      (event.type === 'speeding' || event.evidence === 'confirmed' || event.evidence === 'uncertain'));
}

function saved(v: unknown, id: string, sufficient: boolean): v is SavedScore {
  if (!object(v) || typeof v.trip_id !== 'string' || v.trip_id.toLowerCase() !== id.toLowerCase() || !date(v.scored_at)) return false;
  const numeric = nonnegative(v.value) && v.value <= 100;
  if (v.source === 'mock' || v.source === 'external') return sufficient && numeric && v.details == null;
  return v.source === 'rule_based' && (sufficient ? numeric && Number.isInteger(v.value) : v.value === null) && validDetails(v.details, sufficient);
}

export function parseTripScore(value: unknown, tripId: string): TripScore {
  if (object(value) && typeof value.trip_id === 'string' && value.trip_id.toLowerCase() === tripId.toLowerCase()) {
    if ((value.scoring_status === 'pending' || value.scoring_status === 'processing') && value.score === null) return value as TripScore;
    if (value.scoring_status === 'failed' && value.score === null &&
      (value.failure_code === undefined || failures.includes(String(value.failure_code)))) return value as TripScore;
    if (value.scoring_status === 'completed' && saved(value.score, tripId, true)) return value as TripScore;
    if (value.scoring_status === 'insufficient_data' && value.score === null && saved(value.assessment, tripId, false)) return value as TripScore;
  }
  throw new Error('The saved assessment could not be verified.');
}

export function needsVersionUpgrade(score: SavedScore): boolean {
  return score.source !== 'rule_based' || score.details?.engine_version !== 'drivesense-v1' || score.details?.rule_version !== gpsDrivingRuleVersion;
}
export function scoringStatusLabel(status: string): string {
  return ({ pending: 'Score queued', processing: 'Scoring in progress', completed: 'Assessment ready',
    failed: 'Scoring failed · trip saved', insufficient_data: 'Not enough data to score' } as Record<string, string>)[status] ?? 'Score unavailable';
}
