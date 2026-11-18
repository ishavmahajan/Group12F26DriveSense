import * as Location from 'expo-location';
import { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';

// Background ("Always") location lets a trip keep recording when the app is in
// the background or the screen is locked (AB#66). It only works in a
// development build: in Expo Go the request fails, and we treat that as "not granted".
async function readBackgroundPermission() {
  try {
    return await Location.getBackgroundPermissionsAsync();
  } catch {
    return null;
  }
}

export function useLocationPermission() {
  const [status, setStatus] = useState<Location.PermissionStatus | null>(null);
  const [canAskAgain, setCanAskAgain] = useState(true);
  const [backgroundGranted, setBackgroundGranted] = useState(false);
  const [backgroundCanAskAgain, setBackgroundCanAskAgain] = useState(true);

    // Check what the driver already decided (no pop-up). Runs when the screen
  // loads and again when the app comes back to the front, e.g. after Settings.
  useEffect(() => {
    let active = true;
    const check = () => {
      Promise.all([Location.getForegroundPermissionsAsync(), readBackgroundPermission()])
        .then(([foreground, background]) => {
          if (!active) return;
          setStatus(foreground.status);
          setCanAskAgain(foreground.canAskAgain);
          setBackgroundGranted(background?.granted ?? false);
          setBackgroundCanAskAgain(background?.canAskAgain ?? false);
        })
        .catch(() => {});
    };
    check();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') check();
    });
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);
  // Call this when the driver taps Start Trip: shows the phone's pop-up
  const requestPermission = useCallback(async () => {
    const result = await Location.requestForegroundPermissionsAsync();
    setStatus(result.status);
    setCanAskAgain(result.canAskAgain);
    return result.granted;
  }, []);

  // Call only after foreground access is granted. Resolves to false (never
  // throws) if the driver says no or background location isn't available
  // (Expo Go). On Android 11+ this opens the system settings page.
  const requestBackgroundPermission = useCallback(async () => {
    try {
      const result = await Location.requestBackgroundPermissionsAsync();
      setBackgroundGranted(result.granted);
      setBackgroundCanAskAgain(result.canAskAgain);
      return result.granted;
    } catch (error) {
      console.warn('Background location is not available:', error);
      setBackgroundGranted(false);
      setBackgroundCanAskAgain(false);
      return false;
    }
  }, []);

  return {
    status,
    granted: status === Location.PermissionStatus.GRANTED,
    canAskAgain,
    requestPermission,
    backgroundGranted,
    backgroundCanAskAgain,
    requestBackgroundPermission,
  };
}