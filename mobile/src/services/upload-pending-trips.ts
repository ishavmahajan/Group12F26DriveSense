import type { TripPayload } from './trip-service';
import type { LocalTrip, LocalTripSummary } from '@/types/local-trip';

type Dependencies = {
  listPending: (accountId: string) => Promise<LocalTripSummary[]>;
  getTrip: (accountId: string, clientTripId: string) => Promise<LocalTrip | null>;
  upload: (trip: TripPayload, clientTripId: string, accountId: string) => Promise<string>;
  markSynced: (accountId: string, clientTripId: string, serverTripId: string) => Promise<void>;
  // Marks the account as busy (e.g. so sign-out waits); returns the "done" call
  beginActivity: () => () => void;
  warn: (message: string, error: unknown) => void;
};

// How an "Upload now" run ended:
// - all-uploaded: the phone's pending trips were read again afterwards and none are left
// - some-failed: the read worked, but some trips are still waiting
// - read-failed: the phone's trips couldn't be read, so nothing can be confirmed
// - busy: another run was already going; this one did nothing
export type PendingUploadOutcome =
  | { kind: 'all-uploaded'; remaining: LocalTripSummary[] }
  | { kind: 'some-failed'; remaining: LocalTripSummary[] }
  | { kind: 'read-failed' }
  | { kind: 'busy' };

// Uploads an account's pending trips one at a time, each with its stored
// client trip ID, and marks each synced once the backend confirms it.
// Only one run happens at a time; the lock and the account activity are
// always released, even if something unexpected throws.
export function createPendingTripsUploader(deps: Dependencies) {
  let running = false;

  return async (accountId: string, excludeStartTime: string | null): Promise<PendingUploadOutcome> => {
    if (running) return { kind: 'busy' };
    running = true;
    const endActivity = deps.beginActivity();

    try {
      let trips: LocalTripSummary[];
      try {
        trips = await deps.listPending(accountId);
      } catch (error) {
        deps.warn('Could not read pending trips on the phone:', error);
        return { kind: 'read-failed' };
      }

      let failed = 0;
      for (const summary of trips) {
        if (summary.startTime === excludeStartTime) continue; // shown with its own Retry
        try {
          const trip = await deps.getTrip(accountId, summary.clientTripId);
          if (!trip || trip.status !== 'pending') continue;
          const serverTripId = await deps.upload(trip.payload, trip.clientTripId, accountId);
          await deps.markSynced(accountId, trip.clientTripId, serverTripId);
        } catch (error) {
          failed += 1;
          deps.warn('Could not upload a pending trip:', error);
        }
      }

      // Read again to confirm what's left. Without a successful read, never
      // report that everything was uploaded.
      let remaining: LocalTripSummary[];
      try {
        remaining = (await deps.listPending(accountId)).filter(
          (trip) => trip.startTime !== excludeStartTime,
        );
      } catch (error) {
        deps.warn('Could not read pending trips on the phone:', error);
        return { kind: 'read-failed' };
      }

      return failed === 0 && remaining.length === 0
        ? { kind: 'all-uploaded', remaining }
        : { kind: 'some-failed', remaining };
    } finally {
      running = false;
      endActivity();
    }
  };
}
