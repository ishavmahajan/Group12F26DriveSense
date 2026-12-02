import { beginAccountActivity } from '@/auth/account-activity';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { randomUUID } from 'expo-crypto';
import { addNetworkStateListener, getNetworkStateAsync } from 'expo-network';
import { AppState } from 'react-native';
import { MAX_TRIP_DURATION_MS, tripTimingWarning } from '@/services/trip-upload-plan';
import { watchUploadConnection } from '@/services/upload-connection';
import { classifyUploadError, describeUploadFailure } from '@/services/upload-errors';
import { notifyTripsSynced } from '@/services/trip-sync-events';

import { useGpsCapture } from '@/hooks/use-gps-capture'; // Johayer GPS capture (AB#14)
import { useLocationPermission } from '@/hooks/use-location-permission';
import { useMotionCapture } from '@/hooks/use-motion-capture'; // AB#44
import { buildTripPayload, submitTrip, type TripPayload } from '@/services/trip-service';
import { listLocalTrips, markLocalTripSynced, saveLocalTrip } from '@/storage/local-trips';
import { createRecordedTripSaver } from '@/services/save-recorded-trip';
import { useRecordingAccountId } from '@/hooks/use-recording-account';
import {
  distanceKm,
  formatClock,
  formatDistanceKm,
  formatSpeedKmh,
  liveSpeedKmh,
} from '@/utils/trip-metrics';

export type SaveStatus = 'idle' | 'saving' | 'saved' | 'failed';

type SaveResult =
  | { tripKey: string; status: 'saved'; tripId: string }
  | { tripKey: string; status: 'failed'; retryable: boolean; message: string };

export function useTripSession() {
    const {
    requestPermission,
    canAskAgain,
    backgroundGranted,
    backgroundCanAskAgain,
    requestBackgroundPermission,
  } = useLocationPermission();
    const {
    readings,
    startedAt,
    endedAt,
    isRecording,
    inBackgroundMode,
    startCapture,
    stopCapture,
  } = useGpsCapture();
  const motion = useMotionCapture();
  const getMotionMetadata = motion.getMetadata;
  const stopMotionCapture = motion.stopCapture;
  const stopRecording = useCallback(() => {
    stopMotionCapture();
    stopCapture();
  }, [stopMotionCapture, stopCapture]);
  const [permissionDenied, setPermissionDenied] = useState(false);
    const [backgroundAsked, setBackgroundAsked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const inFlightRef = useRef(false);
  const mountedRef = useRef(true);
  useLayoutEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);
  useEffect(() => {
    if (isRecording || busy) return beginAccountActivity();
  }, [isRecording, busy]);

  useEffect(() => {
    if (!isRecording || !startedAt) return;
    const deadline = Date.parse(startedAt) + MAX_TRIP_DURATION_MS;
    let reachedLimit = false;
    const checkClock = () => {
      const now = Date.now();
      setNowMs(now);
      if (now >= deadline && !reachedLimit) {
        reachedLimit = true;
        stopRecording();
      }
    };
    const id = setInterval(checkClock, 1000);
    const listener = AppState.addEventListener('change', state => {
      if (state === 'active') checkClock();
    });
    checkClock();
    return () => {
      clearInterval(id);
      listener.remove();
    };
  }, [isRecording, startedAt, stopRecording]);

    const completedTrip = useMemo(
    () =>
      buildTripPayload({ startedAt, endedAt, readings, motionReadings: motion.readings, metadata: getMotionMetadata() }),
    [startedAt, endedAt, readings, motion.readings, getMotionMetadata],
  );

  const saveWarning = useMemo(() => completedTrip ? tripTimingWarning(completedTrip) : null, [completedTrip]);

  // Save each finished trip once. A trip is identified by its start time.
  // The result is stored per trip, so starting a new trip clears the status
  // on screen even if the previous save is still finishing.
  const [saveResult, setSaveResult] = useState<SaveResult | null>(null);
  const sentTripsRef = useRef(new Set<string>());
  // True while a save request is in flight. A ref, so a second tap in the
  // same moment sees it before the screen has re-rendered.
  const savingRef = useRef(false);
  const recoveryGeneration = useRef(0);
  const attemptGeneration = useRef(0);
  const [connectionRevision, setConnectionRevision] = useState(0);

  // The account that recorded the trip. It's captured when the save starts, so
  // a trip stays with the account that recorded it.
  const accountId = useRecordingAccountId();
  // Retain an interrupted recording under its original owner when auth changes.
  const snapshot = useRef({ isRecording, startedAt, readings, motionReadings: motion.readings, getMotionReadings: motion.getReadings, getMotionMetadata: motion.getMetadata, accountId });
  useLayoutEffect(() => { snapshot.current = { isRecording, startedAt, readings, motionReadings: motion.readings, getMotionReadings: motion.getReadings, getMotionMetadata: motion.getMetadata, accountId }; });
  useEffect(() => () => {
    const trip = snapshot.current;
    if (!trip.isRecording) return;
    const motionReadings = trip.getMotionReadings();
    const lastTimestamp = [...trip.readings, ...motionReadings].reduce((latest, r) => Math.max(latest, Date.parse(r.recorded_at)), Date.now());
    const payload = buildTripPayload({ ...trip, motionReadings, metadata: trip.getMotionMetadata(), endedAt: new Date(lastTimestamp).toISOString() });
    if (payload) void saveLocalTrip(trip.accountId, payload).catch(() => console.warn('Could not retain interrupted trip.'));
  }, []);
  // Which account each stopped trip was first saved under, so Retry keeps it there
  const recordedByRef = useRef(new Map<string, string>());
  const persistAndUpload = useMemo(() => createRecordedTripSaver({
    newId: randomUUID,
    saveLocal: saveLocalTrip,
    upload: submitTrip,
    markSynced: markLocalTripSynced,
    warn: (message, error) => console.warn(message, error),
  }), []);

  // Development only: show in the Metro logs what's stored on the phone, so
  // keeping trips across app restarts can be checked before History shows them
  useEffect(() => {
    if (__DEV__) logLocalTrips(accountId, 'App opened');
  }, [accountId]);

  const saveTrip = useCallback(async (trip: TripPayload, recordedBy: string) => {
    const tripKey = trip.start_time;
    savingRef.current = true;
    attemptGeneration.current = recoveryGeneration.current;
    const endActivity = beginAccountActivity();
    try {
      const tripId = await persistAndUpload(recordedBy, trip);
      if (mountedRef.current) setSaveResult({ tripKey, status: 'saved', tripId });
      try { notifyTripsSynced(); }
      catch { console.warn('Could not refresh trip lists after upload.'); }
    } catch (error) {
      console.warn('Could not save trip:', error);
      if (mountedRef.current) setSaveResult({ tripKey, status: 'failed', retryable: classifyUploadError(error) === 'temporary', message: describeUploadFailure(error) });
    } finally {
      savingRef.current = false;
      endActivity();
    }
  }, [persistAndUpload]);

  useEffect(() => {
    if (!completedTrip || sentTripsRef.current.has(completedTrip.start_time)) return;
    sentTripsRef.current.add(completedTrip.start_time);
    recordedByRef.current.set(completedTrip.start_time, accountId);
    saveTrip(completedTrip, accountId);
  }, [completedTrip, saveTrip, accountId]);

  // 'idle' until a trip is stopped, then 'saving' until its save finishes
  const currentSaveResult = completedTrip && saveResult?.tripKey === completedTrip.start_time
    ? saveResult
    : null;
  const saveStatus: SaveStatus = completedTrip ? currentSaveResult?.status ?? 'saving' : 'idle';

  // Try again after a failed save. Extra taps while a retry is running are ignored.
  //
  // Safe even if the backend saved the trip but the app never got the response
  // (for example, the connection dropped right after sending): Retry sends the
  // same trip ID, and the backend returns the trip it already saved instead of
  // creating a duplicate.
  function retrySave() {
    if (!completedTrip || saveStatus !== 'failed') return;
    if (savingRef.current) { setSaveResult(null); return; }
    setSaveResult(null);
    saveTrip(completedTrip, recordedByRef.current.get(completedTrip.start_time) ?? accountId);
  }

  useEffect(() => watchUploadConnection({
    getNetworkState: getNetworkStateAsync,
    listenNetwork: addNetworkStateListener,
    currentAppState: () => AppState.currentState ?? null,
    listenAppState: listener => AppState.addEventListener('change', listener),
  }, () => {
    recoveryGeneration.current += 1;
    setConnectionRevision(recoveryGeneration.current);
  }), [accountId]);

  // The pending-trip uploader deliberately excludes this trip. Its saver owns
  // recovery too, retaining the original account and client ID. A reconnect
  // during an in-flight save is consumed only after that save fails.
  useEffect(() => {
    if (AppState.currentState !== 'active' || !completedTrip || savingRef.current || saveResult?.tripKey !== completedTrip.start_time ||
        saveResult.status !== 'failed' || !saveResult.retryable ||
        connectionRevision <= attemptGeneration.current) return;
    const owner = recordedByRef.current.get(completedTrip.start_time);
    if (owner !== accountId) return;
    setSaveResult(null);
    void saveTrip(completedTrip, owner);
  }, [accountId, completedTrip, connectionRevision, saveResult, saveTrip]);

  const elapsedSeconds = useMemo(() => {
    if (!startedAt) return 0;
    const startMs = Date.parse(startedAt);
    if (!Number.isFinite(startMs)) return 0;
    const endMs = isRecording ? nowMs : endedAt ? Date.parse(endedAt) : startMs;
    return Math.max(0, Math.min(endMs - startMs, MAX_TRIP_DURATION_MS) / 1000);
  }, [endedAt, isRecording, nowMs, startedAt]);

  const lastReading = readings.at(-1) ?? null;
  const liveSpeed = liveSpeedKmh(readings);
  const stats = {
    distance: formatDistanceKm(distanceKm(readings)),
    duration: formatClock(elapsedSeconds),
    speed: liveSpeed === null ? '—' : formatSpeedKmh(liveSpeed),
  };

  async function toggleRecording() {
    if (inFlightRef.current) return 'ignored' as const;
    // Don't start a new trip until the previous one has finished saving
    if (!isRecording && savingRef.current) return 'ignored' as const;
    inFlightRef.current = true;
    setBusy(true);
    const endActivity = beginAccountActivity();

    try {
      if (isRecording) {
        stopRecording();
        return 'stopped' as const;
      }

      const granted = await requestPermission();
      if (!mountedRef.current) return 'ignored' as const;
      if (!granted) {
        setPermissionDenied(true);
        return 'denied' as const;
      }

      setPermissionDenied(false);
            // The first time a trip starts in this app session, ask for "Always"
      // location so the trip can keep recording in the background (AB#66).
      // The trip starts either way; Home explains what to do if it's not allowed.
            let backgroundAllowed = backgroundGranted;
      if (!backgroundAsked && !backgroundGranted) {
        if (backgroundCanAskAgain) backgroundAllowed = await requestBackgroundPermission();
        if (!mountedRef.current) return 'ignored' as const;
      }
      setBackgroundAsked(true);
      // With "Always" location the trip keeps recording in the background (AB#67)
      await startCapture({ background: backgroundAllowed });
      if (!mountedRef.current) { stopCapture(); return 'ignored' as const; }
      // Only after GPS is running. If there's no sensor, the trip continues with GPS only.
      await motion.startCapture();
      return 'started' as const;
    } finally {
      inFlightRef.current = false;
      setBusy(false);
      endActivity();
    }
  }

  return {
    isRecording,
    // The stopped trip shown under Start/Stop (it has its own Retry)
    currentTripStartTime: completedTrip?.start_time ?? null,
    currentSavedTripId: currentSaveResult?.status === 'saved' ? currentSaveResult.tripId : null,
    reachedDurationLimit: completedTrip !== null &&
      Date.parse(completedTrip.end_time) - Date.parse(completedTrip.start_time) === MAX_TRIP_DURATION_MS,
    busy,
    permissionDenied,
    canAskAgain,
        // True once a trip has started without "Always" location: the trip only
    // records while the app is open (AB#66)
    backgroundDenied: backgroundAsked && !backgroundGranted,
        // True while the current trip also records in the background (AB#67)
    recordingInBackground: inBackgroundMode,
    readings,
    lastReading,
    stats,
    toggleRecording,
    saveStatus,
    saveWarning,
    saveError: currentSaveResult?.status === 'failed' ? currentSaveResult.message : null,
    // Start Trip stays disabled while the last trip is still saving
    savePending: saveStatus === 'saving',
    retrySave,
    motionCapturing: motion.isCapturing,
    motionUnavailable: motion.sensorUnavailable,
    motionReadingCount: motion.readingCount,
        lastMotionReading: motion.lastReading,
   
  };
}

// Development only: one log line summarizing an account's trips on the phone
async function logLocalTrips(accountId: string, reason: string) {
  try {
    const trips = await listLocalTrips(accountId);
    const pending = trips.filter((trip) => trip.status === 'pending').length;
    console.log(
      `[local trips] ${reason}: ${trips.length} stored for this account ` +
        `(${pending} pending, ${trips.length - pending} synced)` +
        (trips[0] ? `; newest ${trips[0].startTime}, ${trips[0].gpsReadingCount} GPS readings` : ''),
    );
  } catch (error) {
    console.warn('[local trips] could not read trips on the phone:', error);
  }
}


