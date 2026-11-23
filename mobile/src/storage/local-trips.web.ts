import { randomUUID } from 'expo-crypto';

import type { TripPayload } from '@/services/trip-service';
import type { LocalTrip, LocalTripStatus, LocalTripSummary } from '@/types/local-trip';

// Web version of local-trips.ts, used by the Expo web preview only. It keeps
// trips in memory, so they are gone after reloading the page. The phone app
// uses SQLite (local-trips.ts); SQLite on web would need extra Metro and
// server setup that the preview doesn't need.

const trips = new Map<string, LocalTrip>();

function summary({ payload: _payload, ...rest }: LocalTrip): LocalTripSummary {
  return rest;
}

export async function saveLocalTrip(accountId: string, payload: TripPayload, clientTripId: string = randomUUID()): Promise<LocalTrip> {
  const existing = [...trips.values()].find(
    (trip) => trip.accountId === accountId && trip.startTime === payload.start_time,
  );
  if (existing) return existing;

  const now = new Date().toISOString();
  const trip: LocalTrip = {
    clientTripId,
    accountId,
    status: 'pending',
    startTime: payload.start_time,
    endTime: payload.end_time,
    gpsReadingCount: payload.readings.length,
    serverTripId: null,
    createdAt: now,
    updatedAt: now,
    payload,
  };
  trips.set(trip.clientTripId, trip);
  return trip;
}

export async function getLocalTrip(
  accountId: string,
  clientTripId: string,
): Promise<LocalTrip | null> {
  const trip = trips.get(clientTripId);
  return trip && trip.accountId === accountId ? trip : null;
}

export async function listLocalTrips(
  accountId: string,
  status?: LocalTripStatus,
): Promise<LocalTripSummary[]> {
  return [...trips.values()]
    .filter((trip) => trip.accountId === accountId && (!status || trip.status === status))
    .sort((a, b) => b.startTime.localeCompare(a.startTime))
    .map(summary);
}

export async function markLocalTripSynced(
  accountId: string,
  clientTripId: string,
  serverTripId: string,
): Promise<void> {
  const trip = trips.get(clientTripId);
  if (!trip || trip.accountId !== accountId) return;
  trips.set(clientTripId, {
    ...trip,
    status: 'synced',
    serverTripId,
    updatedAt: new Date().toISOString(),
  });
}

