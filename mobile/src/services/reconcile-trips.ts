import type { LocalTripSummary } from '@/types/local-trip';
import type { CompletedTrip } from '@/types/trip';

// A row in History: an uploaded trip from the backend, or a trip still stored
// on the phone waiting to upload
export type HistoryItem =
  | { kind: 'uploaded'; key: string; startMs: number; trip: CompletedTrip }
  | { kind: 'pending'; key: string; startMs: number; trip: LocalTripSummary };

// Pending trips on the phone that the backend already has, matched by the
// stable client trip ID. This happens when a save worked but its reply was
// lost. Each match can be marked synced with the backend's trip ID, without
// uploading the trip again.
export function findConfirmedPendingTrips(
  uploaded: CompletedTrip[],
  pending: LocalTripSummary[],
): { clientTripId: string; serverTripId: string }[] {
  const serverIdByClientId = new Map<string, string>();
  for (const trip of uploaded) {
    if (trip.client_trip_id) serverIdByClientId.set(trip.client_trip_id, trip.trip_id);
  }
  return pending.flatMap((trip) => {
    const serverTripId = serverIdByClientId.get(trip.clientTripId);
    return serverTripId ? [{ clientTripId: trip.clientTripId, serverTripId }] : [];
  });
}

// Uploaded and pending trips together, newest first, with no duplicates: a
// pending trip the backend already has is shown once, as uploaded. Trips are
// matched by client trip ID. If the backend doesn't send IDs (an older
// backend), matching falls back to the start time.
export function combineHistoryItems(
  uploaded: CompletedTrip[],
  pending: LocalTripSummary[],
): HistoryItem[] {
  const backendSendsIds = uploaded.some((trip) => trip.client_trip_id !== undefined);
  const uploadedClientIds = new Set(uploaded.map((trip) => trip.client_trip_id).filter(Boolean));
  const uploadedStarts = new Set(uploaded.map((trip) => Date.parse(trip.start_time)));
  const alreadyUploaded = (trip: LocalTripSummary) =>
    backendSendsIds
      ? uploadedClientIds.has(trip.clientTripId)
      : uploadedStarts.has(Date.parse(trip.startTime));

  const items: HistoryItem[] = [
    ...uploaded.map((trip) => ({
      kind: 'uploaded' as const,
      key: trip.trip_id,
      startMs: Date.parse(trip.start_time),
      trip,
    })),
    ...pending
      .filter((trip) => !alreadyUploaded(trip))
      .map((trip) => ({
        kind: 'pending' as const,
        key: `local-${trip.clientTripId}`,
        startMs: Date.parse(trip.startTime),
        trip,
      })),
  ];
  return items.sort((a, b) => b.startMs - a.startMs);
}
