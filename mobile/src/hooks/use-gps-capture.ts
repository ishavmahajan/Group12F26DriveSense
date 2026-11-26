import * as Location from 'expo-location';
import { useCallback, useEffect, useRef, useState } from 'react';

import { startTripLocationUpdates, stopTripLocationUpdates } from '@/services/trip-location-task';

// One reading. The field names match the backend (POST /trips) and the
// location_readings table, so the save step can send these as they are.
export type GpsReading = {
  recorded_at: string; // ISO date-time, e.g. "2026-11-05T14:30:00.000Z"
  latitude: number;
  longitude: number;
  accuracy_m?: number | null; // metres, null when unavailable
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
  // True when the trip also records in the background (AB#67). False when it
  // only records while the app is open (Expo Go, or no "Always" location).
  const [inBackgroundMode, setInBackgroundMode] = useState(false);

  // Holds the running foreground location "watcher" so we can switch it off later
  const subscriptionRef = useRef<Location.LocationSubscription | null>(null);
  // This recorder's ownership token for the background task, while it's
  // starting or running. Only this token can stop it (see trip-location-controller.ts).
  const backgroundTokenRef = useRef<number | null>(null);
  const generationRef = useRef(0);
  const startMsRef = useRef(0); // when the trip started (ms)
  const lastReadingMsRef = useRef(0); // time of the newest reading (ms)

  // Turns raw locations into readings for the current trip and adds them.
  // Used by both the foreground watcher and the background task.
  const addLocations = useCallback(
    (locations: Location.LocationObject[], generation: number) => {
      if (generation !== generationRef.current) return; // an old trip
      const added: GpsReading[] = [];
      for (const location of locations) {
        const { latitude, longitude, speed, accuracy } = location.coords;
        // Skip impossible coordinates
        if (!isValidCoordinate(latitude, longitude)) continue;
        // Skip old cached fixes from before the trip started
        if (!Number.isFinite(location.timestamp) || location.timestamp < startMsRef.current) continue;

        lastReadingMsRef.current = Math.max(lastReadingMsRef.current, location.timestamp);
        added.push({
          recorded_at: new Date(location.timestamp).toISOString(),
          latitude,
          longitude,
          accuracy_m: accuracy != null && Number.isFinite(accuracy) && accuracy >= 0 ? accuracy : null,
          // Some phones report -1 or null when speed is unknown
          speed_mps: speed != null && Number.isFinite(speed) && speed >= 0 ? speed : null,
        });
      }
      if (added.length > 0) setReadings((previous) => [...previous, ...added]);
    },
    [],
  );

  // Switches off whichever kind of capture this recorder started, including a
  // background start that is still pending
  const stopListening = useCallback(() => {
    subscriptionRef.current?.remove();
    subscriptionRef.current = null;
    const token = backgroundTokenRef.current;
    if (token !== null) {
      backgroundTokenRef.current = null;
      void stopTripLocationUpdates(token);
    }
  }, []);

  // Stop listening and record when the trip ended
  const stopCapture = useCallback(() => {
    generationRef.current += 1;
    if (!subscriptionRef.current && backgroundTokenRef.current === null) return; // nothing is running
    stopListening();
    setIsRecording(false);
    setInBackgroundMode(false);
    // The end time is never earlier than the last reading, so the backend accepts it
    const endMs = Math.max(Date.now(), lastReadingMsRef.current);
    setEndedAt(new Date(endMs).toISOString());
  }, [stopListening]);

  // Start recording (call only after permission is granted). With
  // `background: true` (the driver allowed "Always" location) the trip keeps
  // recording when the app is in the background or the screen is locked. If
  // background updates can't start (e.g. in Expo Go), it falls back to
  // recording while the app is open.
  const startCapture = useCallback(
    async ({ background = false }: { background?: boolean } = {}) => {
      const generation = ++generationRef.current;
      // Safety: never run two at the same time
      stopListening();
      setIsRecording(false);
      setInBackgroundMode(false);

      const startMs = Date.now();
      startMsRef.current = startMs;
      lastReadingMsRef.current = startMs;
      setReadings([]); // each trip starts with an empty list
      setEndedAt(null);

      let usingBackground = false;
      if (background) {
        const { token, started } = startTripLocationUpdates((locations) =>
          addLocations(locations, generation),
        );
        // Kept straight away, so closing the screen while starting releases it
        backgroundTokenRef.current = token;
        try {
          await started;
          usingBackground = true;
        } catch (error) {
          if (backgroundTokenRef.current === token) {
            backgroundTokenRef.current = null;
            void stopTripLocationUpdates(token);
          }
          if (generation === generationRef.current) {
            console.warn('Background location unavailable, recording while the app is open:', error);
          }
        }
      }
      // Stopped, or the screen closed, while starting. stopListening has
      // already released this recorder's background task.
      if (generation !== generationRef.current) throw new Error('Trip start cancelled.');

      if (!usingBackground) {
        try {
          const subscription = await Location.watchPositionAsync(
            {
              accuracy: Location.Accuracy.High,
              timeInterval: 1000, // about one reading per second (Android)
              distanceInterval: 0, // don't wait for the phone to move
            },
            (location) => addLocations([location], generation),
          );
          if (generation !== generationRef.current) {
            subscription.remove();
            throw new Error('Trip start cancelled.');
          }
          subscriptionRef.current = subscription;
        } catch (error) {
          // watchPositionAsync throws when location is unavailable.
          // isRecording stays false and no watcher is left.
          subscriptionRef.current = null;
          setIsRecording(false);
          throw error;
        }
      }

      // Only mark the trip as started once capture is really running
      setIsRecording(true);
      setInBackgroundMode(usingBackground);
      setStartedAt(new Date(startMs).toISOString());
    },
    [addLocations, stopListening],
  );

  // If the screen closes, make sure capture is switched off
  useEffect(() => {
    return () => {
      generationRef.current += 1;
      stopListening();
    };
  }, [stopListening]);

  return { readings, startedAt, endedAt, isRecording, inBackgroundMode, startCapture, stopCapture };
}

