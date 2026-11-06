import { useEffect, useMemo, useState } from 'react';

import { useGpsCapture } from '@/hooks/use-gps-capture';
import { useLocationPermission } from '@/hooks/use-location-permission';
import { buildTripPayload, submitTrip } from '@/services/trip-service';

export function useTripSession() {
  const { requestPermission, canAskAgain } = useLocationPermission();
  const { readings, startedAt, endedAt, isRecording, startCapture, stopCapture } =
    useGpsCapture();
  const [permissionDenied, setPermissionDenied] = useState(false);

  const completedTrip = useMemo(
    () => buildTripPayload({ startedAt, endedAt, readings }),
    [startedAt, endedAt, readings],
  );

  useEffect(() => {
    if (completedTrip) {
      submitTrip(completedTrip);
    }
  }, [completedTrip]);

  async function toggleRecording() {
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
  }

  return {
    isRecording,
    permissionDenied,
    canAskAgain,
    readings,
    toggleRecording,
  };
}
