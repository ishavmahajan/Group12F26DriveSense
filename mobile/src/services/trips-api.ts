import { authenticatedFetch } from './api-client';
import { API_BASE_URL } from '@/config/api';
import { isTripScore } from './score-validation';
import type { CompletedTrip, TripScore } from '@/types/trip';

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

  return trip;
}

export async function fetchTripScore(tripId: string, signal?: AbortSignal): Promise<TripScore> {
  const response = await authenticatedFetch(
    `${API_BASE_URL}/trips/${encodeURIComponent(tripId)}/score`,
    { signal },
  );

  if (response.status === 404 || response.status === 400) {
    throw new TripNotFoundError(tripId);
  }
  if (!response.ok) {
    throw new Error(`Loading score failed with status ${response.status}`);
  }

  const body: unknown = await response.json();
  if (!isTripScore(body, tripId)) {
    throw new Error('The backend sent a score in an unexpected format');
  }
  return body;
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
      typeof trip.client_trip_id === 'string') &&
    (trip.location_readings === undefined ||
      (Array.isArray(trip.location_readings) && trip.location_readings.every(isGpsReading)))
  );
}

function isGpsReading(value: unknown) {
  if (!value || typeof value !== 'object') return false;
  const reading = value as Record<string, unknown>;
  return (
    typeof reading.recorded_at === 'string' &&
    typeof reading.latitude === 'number' &&
    Number.isFinite(reading.latitude) &&
    reading.latitude >= -90 &&
    reading.latitude <= 90 &&
    typeof reading.longitude === 'number' &&
    Number.isFinite(reading.longitude) &&
    reading.longitude >= -180 &&
    reading.longitude <= 180 &&
    (reading.speed_mps === undefined || reading.speed_mps === null ||
      (typeof reading.speed_mps === 'number' && Number.isFinite(reading.speed_mps)))
  );
}

