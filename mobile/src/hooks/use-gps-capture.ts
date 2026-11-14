import * as Location from 'expo-location';
import { useCallback, useEffect, useRef, useState } from 'react';

// One reading. The field names match the backend (POST /trips) and the
// location_readings table, so the save step can send these as they are.
export type GpsReading = {
  recorded_at: string; // ISO date-time, e.g. "2026-11-05T14:30:00.000Z"
  latitude: number;
  longitude: number;
  speed_mps: number | null; // metres per second, or null when the phone can't tell
};

// The backend rejects the whole trip if one coordinate is out of range,
// so we drop impossible values here instead.
function isValidCoordinate(latitude: number, longitude: number) {
  return (
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    latitude >= -90 &&
    latitude <= 90 &&
    longitude >= -180 &&
    longitude <= 180
  );
}

export function useGpsCapture() {
  const [readings, setReadings] = useState<GpsReading[]>([]);
  const [startedAt, setStartedAt] = useState<string | null>(null);
  const [endedAt, setEndedAt] = useState<string | null>(null);
  const [isRecording, setIsRecording] = useState(false);

  // Holds the running location "watcher" so we can switch it off later
  const subscriptionRef = useRef<Location.LocationSubscription | null>(null);
  const generationRef = useRef(0);
  const startMsRef = useRef(0); // when the trip started (ms)
  const lastReadingMsRef = useRef(0); // time of the newest reading (ms)

  // Stop listening and record when the trip ended
  const stopCapture = useCallback(() => {
    generationRef.current += 1;
    if (!subscriptionRef.current) return; // nothing is running
    subscriptionRef.current.remove();
    subscriptionRef.current = null;
    setIsRecording(false);
    // The end time is never earlier than the last reading, so the backend accepts it
    const endMs = Math.max(Date.now(), lastReadingMsRef.current);
    setEndedAt(new Date(endMs).toISOString());
  }, []);

  // Start listening (call only after permission is granted)
  const startCapture = useCallback(async () => {
    const generation = ++generationRef.current;
    // Safety: never run two watchers at the same time
    subscriptionRef.current?.remove();
    subscriptionRef.current = null;
    setIsRecording(false);

    const startMs = Date.now();
    startMsRef.current = startMs;
    lastReadingMsRef.current = startMs;
    setReadings([]); // each trip starts with an empty list
    setEndedAt(null);

    try {
      const subscription = await Location.watchPositionAsync(
        {
          accuracy: Location.Accuracy.High,
          timeInterval: 1000, // about one reading per second (Android)
          distanceInterval: 0, // don't wait for the phone to move
        },
        (location) => {
          if (generation !== generationRef.current) return;
          const { latitude, longitude, speed } = location.coords;

          // Skip impossible coordinates
          if (!isValidCoordinate(latitude, longitude)) return;
          // Skip old cached fixes from before the trip started
          if (location.timestamp < startMsRef.current) return;

          lastReadingMsRef.current = Math.max(lastReadingMsRef.current, location.timestamp);

          const reading: GpsReading = {
            recorded_at: new Date(location.timestamp).toISOString(),
            latitude,
            longitude,
            // Some phones report -1 or null when speed is unknown
            speed_mps: speed != null && speed >= 0 ? speed : null,
          };
          setReadings((previous) => [...previous, reading]);
        },
      );
      if (generation !== generationRef.current) { subscription.remove(); throw new Error('Trip start cancelled.'); }
      subscriptionRef.current = subscription;
    } catch (error) {
      // Tested on Expo web (macOS / Chrome): watchPositionAsync throws when
      // location is unavailable. isRecording stays false and no watcher is left.
      // Physical-device GPS start was not re-run for this change.
      subscriptionRef.current = null;
      setIsRecording(false);
      throw error;
    }

    // Only mark the trip as started once the watcher is really running
    setIsRecording(true);
    setStartedAt(new Date(startMs).toISOString());
  }, []);

  // If the screen closes, make sure the watcher is switched off
  useEffect(() => {
    return () => {
      generationRef.current += 1;
      subscriptionRef.current?.remove();
    };
  }, []);

  return { readings, startedAt, endedAt, isRecording, startCapture, stopCapture };
}
