import { authenticatedFetch } from './api-client';
import { failureKindForStatus, uploadFailure } from './upload-errors';
import { API_BASE_URL } from '@/config/api';
import type { GpsReading } from '@/hooks/use-gps-capture';
import type { MotionReading } from '@/hooks/use-motion-capture';

// The exact shape the backend expects for POST /trips
export type TripPayload = {
  start_time: string; // ISO date-time
  end_time: string; // ISO date-time
  readings: GpsReading[];
    motion_readings: MotionReading[];
};

type CompletedTripInput = {
  startedAt: string | null;
  endedAt: string | null;
  readings: GpsReading[];
    motionReadings: MotionReading[];
};


// The backend accepts at most 10,000 motion readings per trip
// (about 17 minutes at 10 readings per second).
const MAX_MOTION_READINGS = 10000;

// For long trips, keep evenly spaced readings across the whole trip
// (first and last included) so the backend doesn't reject it.
function limitReadings<T>(items: T[], max: number): T[] {
  if (items.length <= max) return items;
  const step = (items.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, i) => items[Math.round(i * step)]);
}

// Turns a finished trip into the object the backend wants.
// Returns null if the trip isn't finished or its times don't make sense.
export function buildTripPayload({
  startedAt,
  endedAt,
  readings,
    motionReadings,
}: CompletedTripInput): TripPayload | null {
  if (!startedAt || !endedAt) return null; // still running, or never started

  const startMs = Date.parse(startedAt);
  const endMs = Date.parse(endedAt);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) {
    return null;
  }

    // The backend rejects the whole trip if a reading falls outside the trip's time window
  const inTrip = (recordedAt: string) => {
    const recordedMs = Date.parse(recordedAt);
    return recordedMs >= startMs && recordedMs <= endMs;
  };

  return {
    start_time: startedAt,
    end_time: endedAt,
    readings: readings.filter((reading) => inTrip(reading.recorded_at)),
    motion_readings: limitReadings(
      motionReadings.filter((reading) => inTrip(reading.recorded_at)),
      MAX_MOTION_READINGS,
    ),
  };
}

// How long one upload may take before it counts as failed. Long enough for a
// long trip on a slow mobile connection.
const UPLOAD_TIMEOUT_MS = 30_000;

// Entry point of the save flow: sends the finished trip to the backend
// (POST /trips) and resolves to the trip's ID once it has been saved.
// Throws if the backend can't be reached or doesn't save the trip.
//
// `clientTripId` is the trip's own ID from the phone (a UUID). Send the same
// ID on every attempt for the same trip: if an earlier attempt was already
// saved, the backend returns that trip instead of saving a duplicate.
export async function submitTrip(trip: TripPayload, clientTripId: string, accountId: string): Promise<string> {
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
