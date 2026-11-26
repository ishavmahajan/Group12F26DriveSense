import { isTripId } from "./trip-validation";
import type { CreateTripUpload, FinalizeTripUpload, TripChunk, UploadMetadata } from "../types/trip-upload";

type Result<T> = { ok: true; value: T } | { ok: false; error: string };
const invalid = <T>(error: string): Result<T> => ({ ok: false, error });
const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const integer = (value: unknown, max: number): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= max;
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

// Require an explicit timezone and reject calendar rollovers (e.g. February 30).
export function timestamp(value: unknown): string | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return null;
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed) || Number(value.slice(11, 13)) > 23 || Number(value.slice(0, 4)) === 0) return null;
  const datePart = value.slice(0, 10);
  const date = new Date(datePart + "T00:00:00Z");
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== datePart) return null;
  return new Date(parsed).toISOString();
}

export function validateCreateUpload(body: unknown): Result<CreateTripUpload> {
  if (!object(body) || typeof body.client_trip_id !== "string" || !isTripId(body.client_trip_id)) return invalid("Client trip ID must be a UUID.");
  const start = timestamp(body.start_time);
  const end = timestamp(body.end_time);
  if (!start || !end || Date.parse(end) <= Date.parse(start) || Date.parse(end) - Date.parse(start) > 7_200_000) return invalid("Trip duration must be positive and at most two hours.");
  if (body.schema_version !== 1) return invalid("Unsupported upload schema version.");
  if (!integer(body.expected_gps_count, 10_000) || !integer(body.expected_motion_count, 80_000)) return invalid("Expected reading counts exceed the upload limits.");
  const metadata = body.metadata;
  if (!object(metadata) || !finite(metadata.requested_motion_hz) || metadata.requested_motion_hz <= 0 || metadata.requested_motion_hz > 10 || metadata.motion_unit !== "g" || typeof metadata.recording_mode !== "string" || !["foreground", "background", "mixed"].includes(metadata.recording_mode) || typeof metadata.motion_sensor_available_at_start !== "boolean" || !Array.isArray(metadata.motion_gaps) || metadata.motion_gaps.length > 1_000) return invalid("Upload metadata is invalid.");
  const conflicts = metadata.timing_conflicts;
  if (conflicts !== undefined && (!object(conflicts) || !integer(conflicts.gps_readings, 10_000) ||
      !integer(conflicts.motion_readings, 80_000) || conflicts.gps_readings + conflicts.motion_readings === 0)) return invalid("Timing conflict counts are invalid.");
  const gaps: UploadMetadata["motion_gaps"] = [];
  for (const gap of metadata.motion_gaps) {
    if (!object(gap)) return invalid("Motion gaps are invalid.");
    const gapStart = timestamp(gap.start_time);
    const gapEnd = timestamp(gap.end_time);
    if (!gapStart || !gapEnd || gapStart < start || gapEnd > end || gapEnd <= gapStart || typeof gap.reason !== "string" || !["background_suspended", "sensor_unavailable", "unknown"].includes(gap.reason)) return invalid("Motion gaps must fall within the trip window.");
    gaps.push({ start_time: gapStart, end_time: gapEnd, reason: gap.reason as UploadMetadata["motion_gaps"][number]["reason"] });
  }
  return { ok: true, value: {
    client_trip_id: body.client_trip_id.toLowerCase(), start_time: start, end_time: end,
    schema_version: 1, expected_gps_count: body.expected_gps_count, expected_motion_count: body.expected_motion_count,
    metadata: { ...(conflicts === undefined ? {} : { timing_conflicts: { gps_readings: (conflicts as Record<string, number>).gps_readings, motion_readings: (conflicts as Record<string, number>).motion_readings } }), requested_motion_hz: metadata.requested_motion_hz, motion_unit: "g", recording_mode: metadata.recording_mode as UploadMetadata["recording_mode"], motion_sensor_available_at_start: metadata.motion_sensor_available_at_start, motion_gaps: gaps },
  } };
}

export function validateChunk(body: unknown): Result<TripChunk> {
  if (!object(body) || !Array.isArray(body.readings) || !Array.isArray(body.motion_readings) || body.readings.length > 1_000 || body.motion_readings.length > 1_000 || body.readings.length + body.motion_readings.length === 0) return invalid("Each chunk needs readings, with at most 1000 per sensor.");
  const readings: TripChunk["readings"] = [];
  const motion: TripChunk["motion_readings"] = [];
  for (const row of body.readings) {
    if (!object(row)) return invalid("GPS reading is invalid.");
    const recorded = timestamp(row.recorded_at);
    if (!recorded || !finite(row.latitude) || row.latitude < -90 || row.latitude > 90 || !finite(row.longitude) || row.longitude < -180 || row.longitude > 180 || (row.speed_mps != null && (!finite(row.speed_mps) || row.speed_mps < 0)) || (row.accuracy_m != null && (!finite(row.accuracy_m) || row.accuracy_m < 0))) return invalid("GPS reading is invalid.");
    if (readings.length && readings[readings.length - 1].recorded_at >= recorded) return invalid("GPS timestamps must increase within a chunk.");
    readings.push({ recorded_at: recorded, latitude: row.latitude, longitude: row.longitude, speed_mps: row.speed_mps as number ?? null, accuracy_m: row.accuracy_m as number ?? null });
  }
  for (const row of body.motion_readings) {
    if (!object(row)) return invalid("Motion reading is invalid.");
    const recorded = timestamp(row.recorded_at);
    if (!recorded || !finite(row.accel_x) || !finite(row.accel_y) || !finite(row.accel_z) || row.unit !== "g") return invalid("Motion reading must use finite acceleration values in g.");
    if (motion.length && motion[motion.length - 1].recorded_at >= recorded) return invalid("Motion timestamps must increase within a chunk.");
    motion.push({ recorded_at: recorded, accel_x: row.accel_x, accel_y: row.accel_y, accel_z: row.accel_z, unit: "g" });
  }
  return { ok: true, value: { readings, motion_readings: motion } };
}

export function validateManifest(body: unknown): Result<FinalizeTripUpload> {
  if (!object(body) || !integer(body.chunk_count, 200) || !integer(body.gps_count, 10_000) || !integer(body.motion_count, 80_000)) return invalid("Finalization manifest is invalid.");
  return { ok: true, value: { chunk_count: body.chunk_count, gps_count: body.gps_count, motion_count: body.motion_count } };
}

export function chunkSequence(value: string): number | null {
  return /^(0|[1-9]\d{0,2})$/.test(value) && Number(value) < 200 ? Number(value) : null;
}
