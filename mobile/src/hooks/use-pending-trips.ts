import { beginAccountActivity } from '@/auth/account-activity';
import { useCallback, useEffect, useRef, useState } from 'react';

import { submitTrip } from '@/services/trip-service';
import { getLocalTrip, listLocalTrips, markLocalTripSynced } from '@/storage/local-trips';
import type { LocalTripSummary } from '@/types/local-trip';

// Result of the last "Upload now": every trip went up, or some are still waiting
export type PendingUploadResult = 'all-uploaded' | 'some-failed' | null;

type Options = {
  // The trip the Home screen is already showing (it has its own Retry), so
  // it isn't counted or uploaded twice
  excludeStartTime: string | null;
  // Any change reloads the list, e.g. after the current trip's save finishes
  refreshKey: string;
};

// Trips stored on the phone for this account that haven't been uploaded yet,
// for example because the connection failed, or the app was closed before the
// upload finished. They stay on the phone until the backend confirms each one.
export function usePendingTrips(accountId: string, { excludeStartTime, refreshKey }: Options) {
  const [pendingTrips, setPendingTrips] = useState<LocalTripSummary[]>([]);
  const [uploading, setUploading] = useState(false);
  const [lastResult, setLastResult] = useState<PendingUploadResult>(null);
  // Set the moment an upload run starts, so a second tap can't start another
  const uploadingRef = useRef(false);

  const load = useCallback(
    () =>
      listLocalTrips(accountId, 'pending').catch((error) => {
        console.warn('Could not read pending trips on the phone:', error);
        return [] as LocalTripSummary[];
      }),
    [accountId],
  );

  // Reload when the screen opens, the account changes or a save finishes
  useEffect(() => {
    let cancelled = false;
    load().then((trips) => {
      if (!cancelled) setPendingTrips(trips);
    });
    return () => {
      cancelled = true;
    };
  }, [load, refreshKey]);

  const visibleTrips = pendingTrips.filter((trip) => trip.startTime !== excludeStartTime);

  // Upload this account's pending trips one at a time. Each keeps its own
  // client trip ID, so a trip the backend already has isn't saved twice.
  // A trip that fails stays pending on the phone for the next attempt.
  const uploadPending = useCallback(async () => {
    if (uploadingRef.current) return;
    uploadingRef.current = true;
    const endActivity = beginAccountActivity();
    setUploading(true);
    setLastResult(null);

    let failed = 0;
    try {
      const trips = (await load()).filter((trip) => trip.startTime !== excludeStartTime);
      for (const summary of trips) {
        try {
          const trip = await getLocalTrip(accountId, summary.clientTripId);
          if (!trip || trip.status !== 'pending') continue;
          const serverTripId = await submitTrip(trip.payload, trip.clientTripId, accountId);
          await markLocalTripSynced(accountId, trip.clientTripId, serverTripId);
        } catch (error) {
          failed += 1;
          console.warn('Could not upload a pending trip:', error);
        }
      }
    } finally {
      setPendingTrips(await load());
      setLastResult(failed > 0 ? 'some-failed' : 'all-uploaded');
      setUploading(false);
      uploadingRef.current = false;
      endActivity();
    }
  }, [accountId, excludeStartTime, load]);

  return { pendingCount: visibleTrips.length, uploading, lastResult, uploadPending };
}
