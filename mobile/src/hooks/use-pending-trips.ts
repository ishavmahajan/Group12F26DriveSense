import { beginAccountActivity } from '@/auth/account-activity';
import { addNetworkStateListener, getNetworkStateAsync } from 'expo-network';
import { useCallback, useEffect, useRef, useState } from 'react';

import { createReconnectDetector, isOnline } from '@/services/reconnect-detector';
import { createRetryPolicy } from '@/services/retry-policy';
import { submitTrip } from '@/services/trip-service';
import { notifyTripsSynced, onTripsSynced } from '@/services/trip-sync-events';
import { tripTimingWarning } from '@/services/trip-upload-plan';
import { createPendingTripsUploader } from '@/services/upload-pending-trips';
import { classifyUploadError, describeUploadFailure } from '@/services/upload-errors';
import { getLocalTrip, listLocalTrips, markLocalTripSynced } from '@/storage/local-trips';
import type { LocalTripSummary } from '@/types/local-trip';

// Result of the last upload run: every trip went up, some are still waiting,
// the driver needs to sign in again, or the phone's saved trips couldn't be read
export type PendingUploadResult =
  | 'all-uploaded'
  | 'some-failed'
  | 'sign-in-required'
  | 'read-failed'
  | null;

// What started an upload run. Automatic retries continue the retry schedule;
// anything else starts it over.
type UploadTrigger = 'manual' | 'reconnect' | 'retry';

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
  classify: classifyUploadError,
  describeFailure: describeUploadFailure,
  describeQuality: tripTimingWarning,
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
  const [failureRetryable, setFailureRetryable] = useState<boolean | undefined>(undefined);
  const [qualityMessage, setQualityMessage] = useState<string | null>(null);
  const [failureMessage, setFailureMessage] = useState<string | null>(null);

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

  // History may mark trips synced (matched by trip ID); reload the list then
  useEffect(
    () =>
      onTripsSynced(() => {
        read().then((result) => {
          if (result.ok) setPendingTrips(result.trips);
        });
      }),
    [read],
  );

  const visibleTrips = pendingTrips.filter((trip) => trip.startTime !== excludeStartTime);

  // Automatic retries for temporary failures (see retry-policy.ts)
  const [retryScheduled, setRetryScheduled] = useState(false);
  const retryPolicyRef = useRef(createRetryPolicy());
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The latest runUpload, so a scheduled retry calls the current version
  const runUploadRef = useRef<((trigger: UploadTrigger) => Promise<void>) | null>(null);

  const cancelRetry = useCallback(() => {
    if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    retryTimerRef.current = null;
    setRetryScheduled(false);
  }, []);

  // Upload this account's pending trips. Also used as "Try again" after a
  // failed read, so trips are picked up again once storage recovers.
  const runUpload = useCallback(
    async (trigger: UploadTrigger) => {
      if (trigger !== 'retry') {
        cancelRetry();
        retryPolicyRef.current.reset();
      }
      setUploading(true);
      setFailureMessage(null);
      setFailureRetryable(undefined);
      setQualityMessage(null);
      try {
        const outcome = await uploadPendingTrips(accountId, excludeStartTime);
        if (outcome.kind === 'busy') return;
        if (outcome.kind === 'read-failed') {
          setLastResult('read-failed');
          return;
        }
        setPendingTrips(outcome.remaining);
        if (outcome.kind === 'account-changed') return; // another account is signed in now
        notifyTripsSynced(); // History refreshes its list

        setLastResult(outcome.kind);
        if (outcome.kind === 'some-failed' || outcome.kind === 'all-uploaded') setQualityMessage(outcome.qualityMessage ?? null);
        if (outcome.kind === 'some-failed') { setFailureMessage(outcome.failureMessage ?? null); setFailureRetryable(outcome.retryable); }
        if (outcome.kind !== 'some-failed' || !outcome.retryable) {
          // Done, or retrying wouldn't help (sign-in needed, or trips refused)
          if (outcome.kind === 'all-uploaded') retryPolicyRef.current.reset();
          cancelRetry();
          return;
        }

        // A temporary failure: try again later, a limited number of times
        const delay = retryPolicyRef.current.next();
        if (delay === null) {
          setRetryScheduled(false);
          return;
        }
        if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
        setRetryScheduled(true);
        retryTimerRef.current = setTimeout(async () => {
          retryTimerRef.current = null;
          setRetryScheduled(false);
          // While offline, skip this retry: reconnecting starts a new upload anyway
          const network = await getNetworkStateAsync().catch(() => null);
          if (network && !isOnline(network)) return;
          runUploadRef.current?.('retry');
        }, delay);
      } finally {
        setUploading(false);
      }
    },
    [accountId, excludeStartTime, cancelRetry],
  );

  useEffect(() => {
    runUploadRef.current = runUpload;
  }, [runUpload]);

  // Stop any scheduled retry when the screen closes or the account changes
  useEffect(() => () => {
    if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    retryTimerRef.current = null;
  }, [accountId]);

  const uploadPending = useCallback(() => runUpload('manual'), [runUpload]);

  // When the connection comes back, upload this account's pending trips
  // automatically. It first checks quietly whether there's anything to send,
  // so a reconnect with nothing pending doesn't change the banner. The shared
  // uploader allows only one run at a time, so a reconnect during "Upload now"
  // (or several reconnects in a row) can't start overlapping runs.
  const syncAfterReconnect = useCallback(async () => {
    const result = await read();
    if (!result.ok) {
      setLastResult('read-failed');
      return;
    }
    if (result.trips.some((trip) => trip.startTime !== excludeStartTime)) {
      await runUpload('reconnect');
    }
  }, [read, excludeStartTime, runUpload]);

  useEffect(() => {
    const detect = createReconnectDetector(() => {
      syncAfterReconnect();
    });
    // The current state is the starting point; later changes come from the listener
    getNetworkStateAsync().then(detect, (error) =>
      console.warn('Could not read the network state:', error),
    );
    const subscription = addNetworkStateListener(detect);
    return () => subscription.remove();
  }, [syncAfterReconnect]);

  return {
    pendingCount: visibleTrips.length,
    uploading,
    lastResult,
    failureMessage,
    failureRetryable,
    qualityMessage,
    retryScheduled,
    uploadPending,
  };
}

