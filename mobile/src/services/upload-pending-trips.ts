import type { TripPayload } from './trip-service';
import type { UploadFailureKind } from './upload-errors';
import type { LocalTrip, LocalTripSummary } from '@/types/local-trip';

type Dependencies = {
  listPending: (accountId: string) => Promise<LocalTripSummary[]>;
  getTrip: (accountId: string, clientTripId: string) => Promise<LocalTrip | null>;
  upload: (trip: TripPayload, clientTripId: string, accountId: string) => Promise<string>;
  markSynced: (accountId: string, clientTripId: string, serverTripId: string) => Promise<void>;
  // Marks the account as busy (e.g. so sign-out waits); returns the "done" call
  beginActivity: () => () => void;
  // Why an upload failed (see upload-errors.ts)
  classify: (error: unknown) => UploadFailureKind;
  warn: (message: string, error: unknown) => void;
  describeFailure?: (error: unknown) => string;
  describeQuality?: (trip: TripPayload) => string | null;
};

// How an upload run ended:
// - all-uploaded: the phone's pending trips were read again afterwards and none are left
// - some-failed: the read worked, but some trips are still waiting. `retryable`
//   is true when at least one failure was temporary (worth trying again later)
// - sign-in-required: the session is gone or was rejected; the run stopped
// - account-changed: a different account is now signed in; the run stopped
//   without uploading anything under it
// - read-failed: the phone's trips couldn't be read, so nothing can be confirmed
// - busy: another run was already going; this one did nothing
export type PendingUploadOutcome =
  | { kind: 'all-uploaded'; remaining: LocalTripSummary[]; qualityMessage?: string }
  | { kind: 'some-failed'; remaining: LocalTripSummary[]; retryable: boolean; failureMessage?: string; qualityMessage?: string }
  | { kind: 'sign-in-required'; remaining: LocalTripSummary[] }
  | { kind: 'account-changed'; remaining: LocalTripSummary[] }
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
      let temporaryFailures = 0;
      let failureMessage: string | undefined;
      const qualityMessages = new Set<string>();
      // Set when continuing would be pointless or unsafe for every other trip
      let stopReason: 'sign-in-required' | 'account-changed' | null = null;
      for (const summary of trips) {
        if (summary.startTime === excludeStartTime) continue; // shown with its own Retry
        try {
          const trip = await deps.getTrip(accountId, summary.clientTripId);
          if (!trip || trip.status !== 'pending') continue;
          const serverTripId = await deps.upload(trip.payload, trip.clientTripId, accountId);
          await deps.markSynced(accountId, trip.clientTripId, serverTripId);
          const quality = deps.describeQuality?.(trip.payload);
          if (quality) qualityMessages.add(quality);
        } catch (error) {
          failed += 1;
          deps.warn('Could not upload a pending trip:', error);
          failureMessage ??= deps.describeFailure?.(error);
          const kind = deps.classify(error);
          if (kind === 'temporary') temporaryFailures += 1;
          // A sign-in problem affects every trip, and a trip must never be
          // uploaded under another account: stop here, keeping all trips.
          if (kind === 'sign-in-required') stopReason = 'sign-in-required';
          if (kind === 'other-account') stopReason = 'account-changed';
          if (stopReason) break;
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

      if (stopReason) return { kind: stopReason, remaining };
      const quality = qualityMessages.size ? { qualityMessage: [...qualityMessages].join(' ') } : {};
      return failed === 0 && remaining.length === 0
        ? { kind: 'all-uploaded', remaining, ...quality }
        : { kind: 'some-failed', remaining, retryable: temporaryFailures > 0, ...(failureMessage ? { failureMessage } : {}), ...quality };
    } finally {
      running = false;
      endActivity();
    }
  };
}

