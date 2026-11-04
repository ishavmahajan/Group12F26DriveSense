import * as Location from 'expo-location';
import { useCallback, useEffect, useState } from 'react';

export function useLocationPermission() {
  const [status, setStatus] = useState<Location.PermissionStatus | null>(null);
  const [canAskAgain, setCanAskAgain] = useState(true);

  // When the screen loads, check what the user already decided (no pop-up)
  useEffect(() => {
    Location.getForegroundPermissionsAsync().then((result) => {
      setStatus(result.status);
      setCanAskAgain(result.canAskAgain);
    });
  }, []);

  // Call this when the driver taps Start Trip: shows the phone's pop-up
  const requestPermission = useCallback(async () => {
    const result = await Location.requestForegroundPermissionsAsync();
    setStatus(result.status);
    setCanAskAgain(result.canAskAgain);
    return result.granted;
  }, []);

  return {
    status,
    granted: status === Location.PermissionStatus.GRANTED,
    canAskAgain,
    requestPermission,
  };
}