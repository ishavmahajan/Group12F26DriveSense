import { Accelerometer } from 'expo-sensors';
import { AppState } from 'react-native';
import { createMotionTimestamps } from '@/services/motion-timestamps';
import { createMotionCoverage } from '@/services/motion-coverage';
import { useCallback, useEffect, useRef, useState } from 'react';

// Request 10 readings per second. Native delivery may pause or vary;
// coverage metadata records gaps rather than assuming this rate was achieved.
const UPDATE_INTERVAL_MS = 100;

// expo-sensors reports acceleration in g-force (1 g = 9.81 m/s²).
// Sent with every reading so the backend and scoring know the unit.
export const MOTION_UNIT = 'g';

// One accelerometer reading. The field names match the backend (POST /trips,
// motion_readings table) so the save step (AB#49) can send them as they are.
export type MotionReading = {
  recorded_at: string; // ISO date-time from the phone's clock
  accel_x: number;
  accel_y: number;
  accel_z: number;
  unit: typeof MOTION_UNIT;
  // Kept locally to audit sensor clock alignment; not sent as acceleration fields.
  sensor_timestamp_s?: number;
  received_at_ms?: number;
};

export function useMotionCapture() {
  const coverage = useRef(createMotionCoverage());
  const timestamps = useRef(createMotionTimestamps());
  useEffect(() => {
    const listener = AppState.addEventListener('change', state => coverage.current.appState(state));
    return () => listener.remove();
  }, []);
  // The running accelerometer listener, so we can switch it off later
  const subscriptionRef = useRef<ReturnType<typeof Accelerometer.addListener> | null>(null);
  // Readings live in a ref: ~10 per second would re-render the screen constantly
  const readingsRef = useRef<MotionReading[]>([]);
  // Bumped on every start, stop and cleanup. A start that finds the number
  // changed after its sensor check knows it was cancelled.
  const startIdRef = useRef(0);
  const [isCapturing, setIsCapturing] = useState(false);
  const [sensorUnavailable, setSensorUnavailable] = useState(false);
  const [readingCount, setReadingCount] = useState(0);
    const [lastReading, setLastReading] = useState<MotionReading | null>(null);
      // This trip's readings, set when capture stops. State (not the ref) so the
  // save flow re-runs once they're ready.
  const [completedReadings, setCompletedReadings] = useState<MotionReading[]>([]);


  // Stop listening. Safe to call when nothing is running.
  const stopCapture = useCallback(() => {
    coverage.current.stop();
    startIdRef.current += 1; // also cancels a start that's still checking the sensor
    if (!subscriptionRef.current) return;
    subscriptionRef.current.remove();
    subscriptionRef.current = null;
    setIsCapturing(false);
    const completed = timestamps.current.normalize(readingsRef.current);
    setReadingCount(completed.length);
    setLastReading(completed.at(-1) ?? null);
    setCompletedReadings(completed);
  }, []);

  // Start listening. Resolves to false (and never throws) if the phone has
  // no usable accelerometer, so the trip can carry on with GPS only.
  const startCapture = useCallback(async () => {
    const startId = ++startIdRef.current;
    timestamps.current = createMotionTimestamps();
    coverage.current.start(Date.now(), AppState.currentState ?? 'unknown');
    // Safety: never run two listeners at the same time
    subscriptionRef.current?.remove();
    subscriptionRef.current = null;
    readingsRef.current = []; // each trip starts with an empty list
    setReadingCount(0);
        setLastReading(null);
            setCompletedReadings([]);
    setIsCapturing(false);

    let available = false;
    try {
      available = await Accelerometer.isAvailableAsync();
    } catch {
      available = false;
    }
    // Stopped, or the screen closed, while we were checking the sensor
    if (startId !== startIdRef.current) return false;
    if (!available) {
      setSensorUnavailable(true);
      return false;
    }

    try {
      Accelerometer.setUpdateInterval(UPDATE_INTERVAL_MS);
      subscriptionRef.current = Accelerometer.addListener(({ x, y, z, timestamp }) => {
        // The backend rejects the whole trip if one value isn't a real number
        if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;
        const received = Date.now();
        timestamps.current.observe(timestamp, received);
        readingsRef.current.push({
          // Final alignment uses all delivery offsets when the trip stops.
          recorded_at: new Date(received).toISOString(),
          ...(Number.isFinite(timestamp) && timestamp >= 0 ? { sensor_timestamp_s: timestamp } : {}),
          received_at_ms: received,
          accel_x: x,
          accel_y: y,
          accel_z: z,
          unit: MOTION_UNIT,
        });
      });
    } catch (error) {
      console.warn('Could not start the accelerometer:', error);
      subscriptionRef.current = null;
      setSensorUnavailable(true);
      return false;
    }

    coverage.current.available(true);
    setSensorUnavailable(false);
    setIsCapturing(true);
    return true;
  }, []);


  // If the screen closes, make sure the listener is switched off
  useEffect(() => {
    const motionCoverage = coverage.current;
    return () => {
      motionCoverage.stop();
      startIdRef.current += 1; // cancel a start that's still checking the sensor
      subscriptionRef.current?.remove();
      subscriptionRef.current = null;
    };
  }, []);

      return {
    isCapturing,
    sensorUnavailable,
    readingCount,
    lastReading,
    readings: completedReadings,
    getReadings: useCallback(() => timestamps.current.normalize(readingsRef.current), []),
    getMetadata: useCallback(() => coverage.current.snapshot(), []),
    startCapture,
    stopCapture,
  };
}

