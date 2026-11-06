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

// Entry point of the save flow. For now it only logs the data;
// the task that sends it to the backend will fill this in.
export function submitTrip(trip: TripPayload) {
  console.log(
    `Trip ready to save: ${trip.start_time} -> ${trip.end_time}, ${trip.readings.length} readings`,
  );
}