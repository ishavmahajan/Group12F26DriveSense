import { authenticatedFetch } from './api-client';
import { failureKindForStatus, uploadFailure } from './upload-errors';
import { API_BASE_URL } from '@/config/api';
import type { GpsReading } from '@/hooks/use-gps-capture';
import type { MotionReading } from '@/hooks/use-motion-capture';
import type { UploadMetadata } from '@/types/trip-upload';
import { createChunkedTripUploader } from './chunked-trip-upload';
import { MAX_TRIP_DURATION_MS } from './trip-upload-plan';

// Saved recording. Versioned recordings use the chunk upload protocol.
export type TripPayload = {
  start_time: string; // ISO date-time
  end_time: string; // ISO date-time
  readings: GpsReading[];
  motion_readings: MotionReading[];
  upload_schema_version?: 1;
  metadata?: UploadMetadata;
};

type CompletedTripInput = {
  startedAt: string | null;
  endedAt: string | null;
  readings: GpsReading[];
  motionReadings: MotionReading[];
  metadata?: UploadMetadata;
};


// Turns a finished trip into the object the backend wants.
// Returns null if the trip isn't finished or its times don't make sense.
export function buildTripPayload({
  startedAt,
  endedAt,
  readings,
  motionReadings,
  metadata,
}: CompletedTripInput): TripPayload | null {
  if (!startedAt || !endedAt) return null; // still running, or never started

  const startMs = Date.parse(startedAt);
  const stoppedMs = Date.parse(endedAt);
  if (!Number.isFinite(startMs) || !Number.isFinite(stoppedMs) || stoppedMs < startMs) {
    return null;
  }
  // A suspended app may only process the stop after the recording deadline.
  const endMs = Math.min(stoppedMs, startMs + MAX_TRIP_DURATION_MS);
  const endTime = endMs === stoppedMs ? endedAt : new Date(endMs).toISOString();

  // Exclude cached fixes and callbacks outside this recording window.
  const inTrip = (recordedAt: string) => {
    const recordedMs = Date.parse(recordedAt);
    return recordedMs >= startMs && recordedMs <= endMs;
  };

  const keptMotion = motionReadings.filter((reading) => inTrip(reading.recorded_at));
  const quality: UploadMetadata = metadata ? { ...metadata, motion_gaps: [...metadata.motion_gaps] }
    : { requested_motion_hz: 10, motion_unit: 'g', recording_mode: 'foreground',
      motion_sensor_available_at_start: false, motion_gaps: endMs > startMs
        ? [{ start_time: startedAt, end_time: endTime, reason: 'unknown' }] : [] };
  if (endMs < stoppedMs) {
    quality.motion_gaps = quality.motion_gaps.flatMap(gap => {
      if (Date.parse(gap.start_time) >= endMs) return [];
      return [Date.parse(gap.end_time) > endMs ? { ...gap, end_time: endTime } : gap];
    });
  }
  // Sampling pauses may happen without a background notification. Keep those
  // unavailable intervals explicit too; never fill them with invented motion.
  if (quality.motion_sensor_available_at_start) {
    const times = [...new Set(keptMotion.map(row => Date.parse(row.recorded_at)))].sort((a, b) => a - b);
    const boundaries = [startMs, ...times, endMs];
    for (let i = 1; i < boundaries.length; i++) {
      if (boundaries[i] - boundaries[i - 1] > 1000) quality.motion_gaps.push({
        start_time: new Date(boundaries[i - 1]).toISOString(), end_time: new Date(boundaries[i]).toISOString(), reason: 'unknown',
      });
    }
  }
  return {
    start_time: startedAt,
    end_time: endTime,
    readings: readings.filter((reading) => inTrip(reading.recorded_at)),
    motion_readings: keptMotion,
    upload_schema_version: 1,
    metadata: quality,
  };
}

// How long one upload may take before it counts as failed. Long enough for a
// long trip on a slow mobile connection.
const UPLOAD_TIMEOUT_MS = 30_000;

// New recordings finalize chunk uploads; old pending recordings retain POST /trips.
// Resolves to the server trip ID only after the complete trip is saved.
// Throws if the backend can't be reached or doesn't save the trip.
//
// `clientTripId` is the trip's own ID from the phone (a UUID). Send the same
// ID on every attempt for the same trip: if an earlier attempt was already
// saved, the backend returns that trip instead of saving a duplicate.
const uploadChunks = createChunkedTripUploader(authenticatedFetch, API_BASE_URL);

export async function submitTrip(trip: TripPayload, clientTripId: string, accountId: string): Promise<string> {
  if (trip.upload_schema_version === 1) return uploadChunks(trip, clientTripId, accountId);
  if (trip.upload_schema_version !== undefined) throw uploadFailure('Unsupported saved trip version.', 'rejected');
  // Unversioned pending recordings retain their original legacy identity/path.
  // Give up on a hanging connection instead of waiting minutes. The trip stays
  // on the phone, and sending it again is safe because of the client trip ID.
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), UPLOAD_TIMEOUT_MS);

  try {
    const response = await authenticatedFetch(`${API_BASE_URL}/trips`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...trip, client_trip_id: clientTripId }),
      signal: controller.signal,
    }, accountId);

    if (!response.ok) {
      // The backend explains what went wrong in { error }
      const body: unknown = await response.json().catch(() => null);
      const reason = (body as { error?: unknown } | null)?.error;
      throw uploadFailure(
        `Saving the trip failed with status ${response.status}` +
          (typeof reason === 'string' ? `: ${reason}` : ''),
        failureKindForStatus(response.status),
        response.status,
      );
    }

    const body: unknown = await response.json();
    const tripId = (body as { trip_id?: unknown } | null)?.trip_id;
    if (typeof tripId !== 'string') {
      throw new Error('The backend saved the trip but sent no trip ID');
    }
    return tripId;
  } catch (error) {
    if (controller.signal.aborted) {
      throw uploadFailure(
        `Saving the trip timed out after ${UPLOAD_TIMEOUT_MS / 1000} seconds`,
        'temporary',
      );
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

