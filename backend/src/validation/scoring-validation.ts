import type { ScoringInput } from "../types/scoring";
import { isTripId, validateTripPayload } from "./trip-validation";

type ScoringValidationResult =
  | { ok: true; trip: ScoringInput }
  | { ok: false; error: string };

export function validateScoringInput(
  input: unknown,
): ScoringValidationResult {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, error: "A saved trip is required." };
  }

  const record = input as Record<string, unknown>;

  if (typeof record.trip_id !== "string" || !isTripId(record.trip_id)) {
    return { ok: false, error: "Trip ID must be a UUID." };
  }

  const result = validateTripPayload(record);

  if (!result.ok) {
    return result;
  }

  if (result.trip.readings.length === 0) {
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

  return {
    ok: true,
    trip: {
      trip_id: record.trip_id,
      start_time: result.trip.start_time,
      end_time: result.trip.end_time,
      readings: result.trip.readings,
      motion_readings: result.trip.motion_readings,
    },
  };
}