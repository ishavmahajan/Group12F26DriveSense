import { useEffect, useMemo, useRef, useState } from 'react';

import { useGpsCapture } from '@/hooks/use-gps-capture'; // Johayer GPS capture (AB#14)
import { useLocationPermission } from '@/hooks/use-location-permission';
import { buildTripPayload, submitTrip } from '@/services/trip-service';
import {
  distanceKm,
  formatClock,
  formatDistanceKm,
  formatSpeedKmh,
  speedKmh,
} from '@/utils/trip-metrics';

export function useTripSession() {
  const { requestPermission, canAskAgain } = useLocationPermission();
  const { readings, startedAt, endedAt, isRecording, startCapture, stopCapture } =
    useGpsCapture();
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

  useEffect(() => {
    if (completedTrip) {
      submitTrip(completedTrip);
    }
  }, [completedTrip]);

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
    inFlightRef.current = true;
    setBusy(true);

    try {
      if (isRecording) {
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
  };
}
