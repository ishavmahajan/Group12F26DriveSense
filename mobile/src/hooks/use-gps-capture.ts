import * as Location from 'expo-location';
import { useCallback, useEffect, useRef, useState } from 'react';

// One GPS reading: where the phone was, and when
export type GpsReading = {
  latitude: number;
  longitude: number;
  timestamp: number; // milliseconds since 1970 (from the phone's location system)
};

export function useGpsCapture() {
  const [readings, setReadings] = useState<GpsReading[]>([]);
  // Holds the running location "watcher" so we can switch it off later
  const subscriptionRef = useRef<Location.LocationSubscription | null>(null);

  // Stop listening for location updates
  const stopCapture = useCallback(() => {
    subscriptionRef.current?.remove();
    subscriptionRef.current = null;
  }, []);

  // Start listening for location updates (call only after permission is granted)
  const startCapture = useCallback(async () => {
    stopCapture(); // safety: never run two watchers at the same time
    setReadings([]); // each trip starts with an empty list

    subscriptionRef.current = await Location.watchPositionAsync(
      {
        accuracy: Location.Accuracy.High,
        timeInterval: 1000, // about one reading per second (Android)
        distanceInterval: 0, // don't wait for the phone to move
      },
      (location) => {
        const reading: GpsReading = {
          latitude: location.coords.latitude,
          longitude: location.coords.longitude,
          timestamp: location.timestamp,
        };
        setReadings((previous) => [...previous, reading]);
      },
    );
  }, [stopCapture]);

  // If the screen closes, make sure the watcher is switched off
  useEffect(() => stopCapture, [stopCapture]);

  return { readings, startCapture, stopCapture };
}