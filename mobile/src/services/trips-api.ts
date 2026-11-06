import { API_BASE_URL } from '@/config/api';
import type { CompletedTrip } from '@/types/trip';

// Asks the backend for the driver's completed trips. The backend returns them
// newest first, so the order is kept as-is.
export async function fetchCompletedTrips(signal?: AbortSignal): Promise<CompletedTrip[]> {
  const response = await fetch(`${API_BASE_URL}/trips`, { signal });

  if (!response.ok) {
    throw new Error(`Loading trips failed with status ${response.status}`);
  }

  const body: unknown = await response.json();
  const trips = (body as { trips?: unknown } | null)?.trips;

  if (!Array.isArray(trips) || !trips.every(isCompletedTrip)) {
    throw new Error('The backend sent trips in an unexpected format');
  }

  return trips;
}

function isCompletedTrip(value: unknown): value is CompletedTrip {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const trip = value as Record<string, unknown>;
  return (
    typeof trip.trip_id === 'string' &&
    typeof trip.start_time === 'string' &&
    typeof trip.end_time === 'string' &&
    typeof trip.scoring_status === 'string'
  );
}
