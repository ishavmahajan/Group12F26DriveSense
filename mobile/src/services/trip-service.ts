import { API_BASE_URL } from '@/config/api';
import type { GpsReading } from '@/hooks/use-gps-capture';

// The exact shape the backend expects for POST /trips
export type TripPayload = {
  start_time: string; // ISO date-time
  end_time: string; // ISO date-time
  readings: GpsReading[];
};

type CompletedTripInput = {
  startedAt: string | null;
  endedAt: string | null;
  readings: GpsReading[];
};

// Turns a finished trip into the object the backend wants.
// Returns null if the trip isn't finished or its times don't make sense.
export function buildTripPayload({
  startedAt,
  endedAt,
  readings,
}: CompletedTripInput): TripPayload | null {
  if (!startedAt || !endedAt) return null; // still running, or never started

  const startMs = Date.parse(startedAt);
  const endMs = Date.parse(endedAt);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) {
    return null;
  }

  // The backend rejects the whole trip if a reading falls outside the trip's time window
  const validReadings = readings.filter((reading) => {
    const recordedMs = Date.parse(reading.recorded_at);
    return recordedMs >= startMs && recordedMs <= endMs;
  });

  return { start_time: startedAt, end_time: endedAt, readings: validReadings };
}

// Entry point of the save flow: sends the finished trip to the backend
// (POST /trips) and resolves to the new trip's ID once it has been saved.
// Throws if the backend can't be reached or doesn't save the trip.
export async function submitTrip(trip: TripPayload): Promise<string> {
  const response = await fetch(`${API_BASE_URL}/trips`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(trip),
  });

  if (!response.ok) {
    // The backend explains what went wrong in { error }
    const body: unknown = await response.json().catch(() => null);
    const reason = (body as { error?: unknown } | null)?.error;
    throw new Error(
      `Saving the trip failed with status ${response.status}` +
        (typeof reason === 'string' ? `: ${reason}` : ''),
    );
  }

  const body: unknown = await response.json();
  const tripId = (body as { trip_id?: unknown } | null)?.trip_id;
  if (typeof tripId !== 'string') {
    throw new Error('The backend saved the trip but sent no trip ID');
  }
  return tripId;
}