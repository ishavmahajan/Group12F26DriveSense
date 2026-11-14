import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useGpsCapture } from '@/hooks/use-gps-capture'; // Johayer GPS capture (AB#14)
import { useLocationPermission } from '@/hooks/use-location-permission';
import { useMotionCapture } from '@/hooks/use-motion-capture'; // AB#44
import { buildTripPayload, submitTrip, type TripPayload } from '@/services/trip-service';
import {
  distanceKm,
  formatClock,
  formatDistanceKm,
  formatSpeedKmh,
  speedKmh,
} from '@/utils/trip-metrics';

export type SaveStatus = 'idle' | 'saving' | 'saved' | 'failed';

type SaveResult =
  | { tripKey: string; status: 'saved'; tripId: string }
  | { tripKey: string; status: 'failed' };

export function useTripSession() {
  const { requestPermission, canAskAgain } = useLocationPermission();
  const { readings, startedAt, endedAt, isRecording, startCapture, stopCapture } =
    useGpsCapture();
  const motion = useMotionCapture();
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const inFlightRef = useRef(false);

  useEffect(() => {
    if (!isRecording || !startedAt) return;
    setNowMs(Date.now());
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [isRecording, startedAt]);

  const completedTrip = useMemo(
    () => buildTripPayload({ startedAt, endedAt, readings }),
    [startedAt, endedAt, readings],
  );

  // Save each finished trip once. A trip is identified by its start time.
  // The result is stored per trip, so starting a new trip clears the status
  // on screen even if the previous save is still finishing.
  const [saveResult, setSaveResult] = useState<SaveResult | null>(null);
  const sentTripsRef = useRef(new Set<string>());
  // True while a save request is in flight. A ref, so a second tap in the
  // same moment sees it before the screen has re-rendered.
  const savingRef = useRef(false);

  const saveTrip = useCallback(async (trip: TripPayload) => {
    const tripKey = trip.start_time;
    savingRef.current = true;
    try {
      const tripId = await submitTrip(trip);
      setSaveResult({ tripKey, status: 'saved', tripId });
    } catch (error) {
      console.warn('Could not save trip:', error);
      setSaveResult({ tripKey, status: 'failed' });
    } finally {
      savingRef.current = false;
    }
  }, []);

  useEffect(() => {
    if (!completedTrip || sentTripsRef.current.has(completedTrip.start_time)) return;
    sentTripsRef.current.add(completedTrip.start_time);
    saveTrip(completedTrip);
  }, [completedTrip, saveTrip]);

  // 'idle' until a trip is stopped, then 'saving' until its save finishes
  const saveStatus: SaveStatus = !completedTrip
    ? 'idle'
    : saveResult?.tripKey === completedTrip.start_time
      ? saveResult.status
      : 'saving';

  // Try again after a failed save. Extra taps while a retry is running are ignored.
  //
  // Known limitation: if the backend saved the trip but the app never got the
  // response (for example, the connection dropped right after the request was
  // sent), the save shows as failed and Retry saves the trip a second time,
  // creating a duplicate in History. Preventing that needs the backend to
  // recognize a repeated trip (e.g. a client-generated trip ID).
  function retrySave() {
    if (savingRef.current || !completedTrip || saveStatus !== 'failed') return;
    setSaveResult(null);
    saveTrip(completedTrip);
  }

  const elapsedSeconds = useMemo(() => {
    if (!startedAt) return 0;
    const startMs = Date.parse(startedAt);
    if (!Number.isFinite(startMs)) return 0;
    const endMs = isRecording ? nowMs : endedAt ? Date.parse(endedAt) : startMs;
    return Math.max(0, (endMs - startMs) / 1000);
  }, [endedAt, isRecording, nowMs, startedAt]);

  const lastReading = readings.at(-1) ?? null;
  const stats = {
    distance: formatDistanceKm(distanceKm(readings)),
    duration: formatClock(elapsedSeconds),
    speed: formatSpeedKmh(speedKmh(lastReading?.speed_mps)),
  };

  async function toggleRecording() {
    if (inFlightRef.current) return 'ignored' as const;
    // Don't start a new trip until the previous one has finished saving
    if (!isRecording && savingRef.current) return 'ignored' as const;
    inFlightRef.current = true;
    setBusy(true);

    try {
      if (isRecording) {
        motion.stopCapture(); // motion stops with the trip
        stopCapture();
        return 'stopped' as const;
      }

      const granted = await requestPermission();
      if (!granted) {
        setPermissionDenied(true);
        return 'denied' as const;
      }

      setPermissionDenied(false);
      await startCapture();
      // Only after GPS is running. If there's no sensor, the trip continues with GPS only.
      await motion.startCapture();
      return 'started' as const;
    } finally {
      inFlightRef.current = false;
      setBusy(false);
    }
  }

  return {
    isRecording,
    busy,
    permissionDenied,
    canAskAgain,
    readings,
    lastReading,
    stats,
    toggleRecording,
    saveStatus,
    // Start Trip stays disabled while the last trip is still saving
    savePending: saveStatus === 'saving',
    retrySave,
    motionCapturing: motion.isCapturing,
    motionUnavailable: motion.sensorUnavailable,
    motionReadingCount: motion.readingCount,
        lastMotionReading: motion.lastReading,
    getMotionReadings: motion.getReadings,
  };
}
