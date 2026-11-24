import { authenticatedFetch } from './api-client';
import { API_BASE_URL } from '@/config/api';
import type { CompletedTrip, RouteReading } from '@/types/trip';

// Asks the backend for the driver's completed trips. The backend returns them
// newest first, so the order is kept as-is.
export async function fetchCompletedTrips(signal?: AbortSignal, accountId?: string): Promise<CompletedTrip[]> {
  const response = await authenticatedFetch(`${API_BASE_URL}/trips`, { signal }, accountId);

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

// Thrown when the backend has no completed trip with the requested ID
export class TripNotFoundError extends Error {
  constructor(tripId: string) {
    super(`Trip ${tripId} was not found`);
    this.name = 'TripNotFoundError';
  }
}

// Asks the backend for one completed trip, for the trip details screen.
export async function fetchCompletedTrip(tripId: string, signal?: AbortSignal, accountId?: string): Promise<CompletedTrip> {
  const response = await authenticatedFetch(`${API_BASE_URL}/trips/${encodeURIComponent(tripId)}`, { signal }, accountId);

  // 400 means the ID isn't a valid trip ID, so there's no such trip either
  if (response.status === 404 || response.status === 400) {
    throw new TripNotFoundError(tripId);
  }
  if (!response.ok) {
    throw new Error(`Loading trip failed with status ${response.status}`);
  }

  const body: unknown = await response.json();
  const trip = (body as { trip?: unknown } | null)?.trip;

  if (!isCompletedTrip(trip) || trip.trip_id.toLowerCase() !== tripId.toLowerCase()) {
    throw new Error('The backend sent the trip in an unexpected format');
  }

  const { location_readings, ...summary } = trip;
  return Array.isArray(location_readings)
    ? { ...summary, location_readings: location_readings.filter(isRouteReading) }
    : summary;
}

function isRouteReading(value: unknown): value is RouteReading {
  if (!value || typeof value !== 'object') return false;
  const { latitude, longitude } = value as Partial<RouteReading>;
  return typeof latitude === 'number' && Math.abs(latitude) <= 90 &&
    typeof longitude === 'number' && Math.abs(longitude) <= 180;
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
    typeof trip.scoring_status === 'string' &&
    (trip.client_trip_id === undefined ||
      trip.client_trip_id === null ||
      typeof trip.client_trip_id === 'string')
  );
}

