import type { ScoringInput } from "../types/scoring";
import { isTripId, validateTripPayload } from "./trip-validation";
import { timestamp } from "./trip-upload-validation";

// PostgREST preserves PostgreSQL microseconds; scoring uses millisecond UTC.
// Truncate only fractional precision, then retain strict calendar/timezone checks.
function savedTimestamp(value: string): string | null {
  return timestamp(value.replace(/(\.\d{3})\d{1,3}(?=Z$|[+-]\d{2}:\d{2}$)/, "$1"));
}

type ScoringValidationResult =
  | { ok: true; trip: ScoringInput }
  | { ok: false; error: string };

export function validateScoringInput(
  input: unknown,
  allowEmptyGps = false,
): ScoringValidationResult {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, error: "A saved trip is required." };
  }

  const record = input as Record<string, unknown>;

  if (typeof record.trip_id !== "string" || !isTripId(record.trip_id)) {
    return { ok: false, error: "Trip ID must be a UUID." };
  }

  // Saved chunked trips can contain 80k readings; the legacy HTTP save keeps 10k.
  const result = validateTripPayload(record, 80000);

  if (!result.ok) {
    return result;
  }

  if (!allowEmptyGps && result.trip.readings.length === 0) {
    return {
      ok: false,
      error: "At least one GPS reading is required for scoring.",
    };
  }

  if (result.trip.motion_readings.some((reading) => reading.unit !== "g")) {
    return {
      ok: false,
      error: "Motion readings must use g as the acceleration unit.",
    };
  }

  const start = savedTimestamp(result.trip.start_time);
  const end = savedTimestamp(result.trip.end_time);
  const readings = result.trip.readings.map(row => ({ ...row, recorded_at: savedTimestamp(row.recorded_at) }));
  const motion = result.trip.motion_readings.map(row => ({ ...row, recorded_at: savedTimestamp(row.recorded_at) }));
  if (!start || !end || readings.some(row => !row.recorded_at) || motion.some(row => !row.recorded_at)) {
    return { ok: false, error: "Saved trip timestamps are invalid." };
  }

  return {
    ok: true,
    trip: {
      trip_id: record.trip_id,
      start_time: start,
      end_time: end,
      readings: readings as ScoringInput["readings"],
      motion_readings: motion as ScoringInput["motion_readings"],
      upload_metadata: record.upload_metadata as ScoringInput["upload_metadata"],
    },
  };
}
