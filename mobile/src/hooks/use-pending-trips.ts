import { beginAccountActivity } from '@/auth/account-activity';
import { useCallback, useEffect, useState } from 'react';

import { submitTrip } from '@/services/trip-service';
import { createPendingTripsUploader } from '@/services/upload-pending-trips';
import { getLocalTrip, listLocalTrips, markLocalTripSynced } from '@/storage/local-trips';
import type { LocalTripSummary } from '@/types/local-trip';

// Result of the last "Upload now": every trip went up, some are still
// waiting, or the phone's saved trips couldn't be read
export type PendingUploadResult = 'all-uploaded' | 'some-failed' | 'read-failed' | null;

type Options = {
  // The trip the Home screen is already showing (it has its own Retry), so
  // it isn't counted or uploaded twice
  excludeStartTime: string | null;
  // Any change reloads the list, e.g. after the current trip's save finishes
  refreshKey: string;
};

// One uploader for the whole app, so two screens can't run uploads at once
const uploadPendingTrips = createPendingTripsUploader({
  listPending: (accountId) => listLocalTrips(accountId, 'pending'),
  getTrip: getLocalTrip,
  upload: submitTrip,
  markSynced: markLocalTripSynced,
  beginActivity: beginAccountActivity,
  warn: (message, error) => console.warn(message, error),
});

type ReadResult = { ok: true; trips: LocalTripSummary[] } | { ok: false };

// Trips stored on the phone for this account that haven't been uploaded yet,
// for example because the connection failed, or the app was closed before the
// upload finished. They stay on the phone until the backend confirms each one.
export function usePendingTrips(accountId: string, { excludeStartTime, refreshKey }: Options) {
  const [pendingTrips, setPendingTrips] = useState<LocalTripSummary[]>([]);
  const [uploading, setUploading] = useState(false);
  const [lastResult, setLastResult] = useState<PendingUploadResult>(null);

  const read = useCallback(
    (): Promise<ReadResult> =>
      listLocalTrips(accountId, 'pending').then(
        (trips) => ({ ok: true, trips }),
        (error) => {
          console.warn('Could not read pending trips on the phone:', error);
          return { ok: false };
        },
      ),
    [accountId],
  );

  // Reload when the screen opens, the account changes or a save finishes.
  // A failed read is shown as an error, not as "no pending trips".
  useEffect(() => {
    let cancelled = false;
    read().then((result) => {
      if (cancelled) return;
      if (result.ok) {
        setPendingTrips(result.trips);
        setLastResult((previous) => (previous === 'read-failed' ? null : previous));
      } else {
        setLastResult('read-failed');
      }
    });
    return () => {
      cancelled = true;
    };
  }, [read, refreshKey]);

  const visibleTrips = pendingTrips.filter((trip) => trip.startTime !== excludeStartTime);

  // Upload this account's pending trips. Also used as "Try again" after a
  // failed read, so trips are picked up again once storage recovers.
  const uploadPending = useCallback(async () => {
    setUploading(true);
    try {
      const outcome = await uploadPendingTrips(accountId, excludeStartTime);
      if (outcome.kind === 'busy') return;
      if (outcome.kind === 'read-failed') {
        setLastResult('read-failed');
        return;
      }
      setPendingTrips(outcome.remaining);
      setLastResult(outcome.kind);
    } finally {
      setUploading(false);
    }
  }, [accountId, excludeStartTime]);

  return { pendingCount: visibleTrips.length, uploading, lastResult, uploadPending };
}
