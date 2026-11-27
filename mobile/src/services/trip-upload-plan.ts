import type { TripPayload } from './trip-service';
import type { UploadMetadata } from '@/types/trip-upload';
import { uploadFailure } from './upload-errors';

export const CHUNK_BYTES = 240 * 1024; // Below the server's 256 KiB wire limit.
export const MAX_TRIP_DURATION_MS = 2 * 60 * 60 * 1000;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (value: unknown): value is string => typeof value === 'string' && uuid.test(value);
const invalid = (message: string, code = 'invalid_recording'): never => { throw uploadFailure(message, 'rejected', undefined, code); };
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
export function uploadTimestamp(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return invalid('A trip timestamp is invalid.', 'invalid_sensor_time');
  const ms = Date.parse(value), date = value.slice(0, 10);
  if (!Number.isFinite(ms) || +value.slice(11, 13) > 23 || +value.slice(0, 4) === 0 ||
      new Date(date + 'T00:00:00Z').toISOString().slice(0, 10) !== date) return invalid('A trip timestamp is invalid.', 'invalid_sensor_time');
  return new Date(ms).toISOString();
}
function ordered<T extends { recorded_at: string }>(rows: T[], start: string, end: string) {
  rows.sort((a, b) => a.recorded_at.localeCompare(b.recorded_at));
  const readings: T[] = [], conflicts: { time: string; count: number }[] = [];
  for (let i = 0; i < rows.length;) {
    const row = rows[i];
    if (row.recorded_at < start || row.recorded_at > end) invalid('A sensor reading falls outside the trip.');
    let next = i + 1;
    while (next < rows.length && rows[next].recorded_at === row.recorded_at) next++;
    if (next > i + 1 && rows.slice(i, next).some(other => JSON.stringify(other) !== JSON.stringify(row))) {
      // Retain raw rows in SQLite, but never guess which conflicting value is real.
      conflicts.push({ time: row.recorded_at, count: next - i });
    } else readings.push(row);
    i = next;
  }
  return { readings, conflicts };
}
function metadata(value: UploadMetadata | undefined, start: string, end: string): UploadMetadata {
  if (!value || !finite(value.requested_motion_hz) || value.requested_motion_hz <= 0 || value.requested_motion_hz > 10 ||
      value.motion_unit !== 'g' || !['foreground', 'background', 'mixed'].includes(value.recording_mode) ||
      typeof value.motion_sensor_available_at_start !== 'boolean' || !Array.isArray(value.motion_gaps) || value.motion_gaps.length > 1000) {
    return invalid('Recording metadata is invalid.', 'invalid_metadata');
  }
  const conflicts = value.timing_conflicts;
  if (conflicts && (!Number.isInteger(conflicts.gps_readings) || conflicts.gps_readings < 0 || conflicts.gps_readings > 10000 ||
      !Number.isInteger(conflicts.motion_readings) || conflicts.motion_readings < 0 || conflicts.motion_readings > 80000 ||
      conflicts.gps_readings + conflicts.motion_readings === 0)) invalid('Timing conflict counts are invalid.', 'invalid_metadata');
  return { ...(conflicts ? { timing_conflicts: { ...conflicts } } : {}), requested_motion_hz: value.requested_motion_hz, motion_unit: 'g', recording_mode: value.recording_mode,
    motion_sensor_available_at_start: value.motion_sensor_available_at_start,
    motion_gaps: value.motion_gaps.map(gap => {
      const a = uploadTimestamp(gap.start_time), b = uploadTimestamp(gap.end_time);
      if (a < start || b > end || a >= b || !['background_suspended', 'sensor_unavailable', 'unknown'].includes(gap.reason)) invalid('Motion gap metadata is invalid.', 'invalid_metadata');
      return { start_time: a, end_time: b, reason: gap.reason };
    }) };
}

function prepareSamples(trip: TripPayload) {
  const start = uploadTimestamp(trip.start_time), end = uploadTimestamp(trip.end_time);
  if (end <= start || Date.parse(end) - Date.parse(start) > MAX_TRIP_DURATION_MS) return invalid('Trips must be positive and at most two hours.', 'invalid_duration');
  if (!Array.isArray(trip.readings) || !Array.isArray(trip.motion_readings) || trip.readings.length > 10000 || trip.motion_readings.length > 80000) return invalid('Trip exceeds the supported sensor limits. The full recording remains on this phone.', 'recording_limits');
  const gpsStream = ordered(trip.readings.map(row => {
    if (!finite(row.latitude) || Math.abs(row.latitude) > 90 || !finite(row.longitude) || Math.abs(row.longitude) > 180 ||
        (row.speed_mps != null && (!finite(row.speed_mps) || row.speed_mps < 0)) ||
        (row.accuracy_m != null && (!finite(row.accuracy_m) || row.accuracy_m < 0))) return invalid('GPS data is invalid.', 'invalid_gps');
    return { recorded_at: uploadTimestamp(row.recorded_at), latitude: row.latitude, longitude: row.longitude,
      speed_mps: row.speed_mps ?? null, accuracy_m: row.accuracy_m ?? null };
  }), start, end);
  const motionStream = ordered(trip.motion_readings.map(row => {
    if (![row.accel_x, row.accel_y, row.accel_z].every(finite) || row.unit !== 'g') return invalid('Motion data must contain finite acceleration in g.', 'invalid_motion');
    return { recorded_at: uploadTimestamp(row.recorded_at), accel_x: row.accel_x, accel_y: row.accel_y, accel_z: row.accel_z, unit: 'g' as const };
  }), start, end);
  const gps = gpsStream.readings, motion = motionStream.readings;
  const quality = metadata(trip.metadata, start, end);
  // Invalidate adjacent GPS fixes so distance/coverage cannot bridge an
  // ambiguous instant, including a short gap that would otherwise look usable.
  let cursor = 0;
  for (const conflict of gpsStream.conflicts) {
    while (cursor < gps.length && gps[cursor].recorded_at < conflict.time) cursor++;
    if (cursor > 0) gps[cursor - 1].accuracy_m = null;
    if (cursor < gps.length) gps[cursor].accuracy_m = null;
  }
  cursor = 0;
  const extraGaps: UploadMetadata['motion_gaps'] = [];
  for (const conflict of motionStream.conflicts) {
    while (cursor < motion.length && motion[cursor].recorded_at < conflict.time) cursor++;
    const from = cursor > 0 ? motion[cursor - 1].recorded_at : start;
    const to = cursor < motion.length ? motion[cursor].recorded_at : end;
    if (from < to) extraGaps.push({ start_time: from, end_time: to, reason: 'unknown' });
  }
  if (extraGaps.length) {
    const merged: UploadMetadata['motion_gaps'] = [];
    for (const gap of [...quality.motion_gaps, ...extraGaps].sort((a, b) => a.start_time.localeCompare(b.start_time))) {
      const last = merged.at(-1);
      if (last && gap.start_time <= last.end_time) {
        if (gap.end_time > last.end_time) last.end_time = gap.end_time;
        if (last.reason !== gap.reason) last.reason = 'unknown';
      } else merged.push({ ...gap });
    }
    if (merged.length > 1000) invalid('Too many unavailable motion intervals.', 'invalid_metadata');
    quality.motion_gaps = merged;
  }
  const gpsConflicts = gpsStream.conflicts.reduce((n, group) => n + group.count, 0);
  const motionConflicts = motionStream.conflicts.reduce((n, group) => n + group.count, 0);
  if (gpsConflicts || motionConflicts) quality.timing_conflicts = {
    gps_readings: Math.max(gpsConflicts, quality.timing_conflicts?.gps_readings ?? 0),
    motion_readings: Math.max(motionConflicts, quality.timing_conflicts?.motion_readings ?? 0),
  };
  const audit = quality.timing_conflicts;
  const qualityWarning = audit ? `${audit.gps_readings} GPS and ${audit.motion_readings} motion readings with conflicting times were excluded from upload and marked as unavailable coverage. The original recording is kept on this phone.` : null;
  return { start, end, gps, motion, quality, qualityWarning };
}

export function tripTimingWarning(trip: TripPayload): string | null {
  if (trip.upload_schema_version !== 1) return null;
  try { return prepareSamples(trip).qualityWarning; } catch { return null; }
}

// Existing valid schema-1 plans keep byte-identical boundaries. Conflict
// recovery only changes recordings the previous planner rejected before create.
// All serialized fields are validated ASCII, so length equals UTF-8 bytes.
export function planTripUpload(trip: TripPayload, clientTripId: string) {
  if (!isUuid(clientTripId) || trip.upload_schema_version !== 1) return invalid('Invalid chunk upload identity or version.');
  const { start, end, gps, motion, quality, qualityWarning } = prepareSamples(trip);
  const create = { client_trip_id: clientTripId.toLowerCase(), start_time: start, end_time: end, schema_version: 1,
    expected_gps_count: gps.length, expected_motion_count: motion.length, metadata: quality };
  const bodies: string[] = [], counts: { gps: number; motion: number }[] = [];
  let g = 0, m = 0;
  while (g < gps.length || m < motion.length) {
    const gpsJson: string[] = [], motionJson: string[] = [];
    let size = '{"readings":[],"motion_readings":[]}'.length;
    while (g < gps.length && gpsJson.length < 1000) {
      const json = JSON.stringify(gps[g]), extra = json.length + (gpsJson.length ? 1 : 0);
      if (size + extra > CHUNK_BYTES) break;
      gpsJson.push(json); size += extra; g++;
    }
    while (m < motion.length && motionJson.length < 1000) {
      const json = JSON.stringify(motion[m]), extra = json.length + (motionJson.length ? 1 : 0);
      if (size + extra > CHUNK_BYTES) break;
      motionJson.push(json); size += extra; m++;
    }
    if (!gpsJson.length && !motionJson.length) return invalid('A sensor reading exceeds the chunk size.');
    bodies.push(`{"readings":[${gpsJson.join(',')}],"motion_readings":[${motionJson.join(',')}]}`);
    counts.push({ gps: gpsJson.length, motion: motionJson.length });
  }
  if (bodies.length > 200) return invalid('Trip requires too many chunks.');
  const createBody = JSON.stringify(create);
  if (createBody.length > CHUNK_BYTES) return invalid('Recording metadata exceeds the upload limit.');
  return { createBody, bodies, counts, qualityWarning, clientTripId: create.client_trip_id,
    manifestBody: JSON.stringify({ chunk_count: bodies.length, gps_count: gps.length, motion_count: motion.length }) };
}
