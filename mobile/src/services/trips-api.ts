import { authenticatedFetch } from './api-client';
import { API_BASE_URL } from '@/config/api';
import type { CompletedTrip, TripScore } from '@/types/trip';

// Asks the backend for the driver's completed trips. The backend returns them
// newest first, so the order is kept as-is.
export async function fetchCompletedTrips(signal?: AbortSignal): Promise<CompletedTrip[]> {
  const response = await authenticatedFetch(`${API_BASE_URL}/trips`, { signal });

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
export async function fetchCompletedTrip(tripId: string, signal?: AbortSignal): Promise<CompletedTrip> {
  const response = await authenticatedFetch(`${API_BASE_URL}/trips/${encodeURIComponent(tripId)}`, { signal });

  // 400 means the ID isn't a valid trip ID, so there's no such trip either
  if (response.status === 404 || response.status === 400) {
    throw new TripNotFoundError(tripId);
  }
  if (!response.ok) {
    throw new Error(`Loading trip failed with status ${response.status}`);
  }

  const body: unknown = await response.json();
  const trip = (body as { trip?: unknown } | null)?.trip;

  if (!isCompletedTrip(trip)) {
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
      typeof trip.client_trip_id === 'string')
  );
}

function isTripScore(value: unknown, tripId: string): value is TripScore {
  if (!value || typeof value !== 'object') return false;
  const result = value as Record<string, unknown>;
  if (
    result.trip_id !== tripId ||
    !['pending', 'processing', 'completed', 'failed'].includes(String(result.scoring_status))
  ) {
    return false;
  }
  if (result.scoring_status !== 'completed') return result.score === null;
  if (!result.score || typeof result.score !== 'object') return false;
  const score = result.score as Record<string, unknown>;
  return (
    score.trip_id === tripId &&
    typeof score.value === 'number' &&
    Number.isFinite(score.value) &&
    score.value >= 0 &&
    score.value <= 100 &&
    (score.source === 'mock' || score.source === 'external') &&
    typeof score.scored_at === 'string'
  );
}
