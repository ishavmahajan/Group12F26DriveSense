import { Accelerometer } from 'expo-sensors';
import { useCallback, useEffect, useRef, useState } from 'react';

// About 10 readings per second. Enough for braking and cornering,
// and well below Android's 200 Hz limit (no extra permission needed).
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
};

export function useMotionCapture() {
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
    startIdRef.current += 1; // also cancels a start that's still checking the sensor
    if (!subscriptionRef.current) return;
    subscriptionRef.current.remove();
    subscriptionRef.current = null;
    setIsCapturing(false);
    setReadingCount(readingsRef.current.length);
        setLastReading(readingsRef.current.at(-1) ?? null);
            setCompletedReadings([...readingsRef.current]);
  }, []);

  // Start listening. Resolves to false (and never throws) if the phone has
  // no usable accelerometer, so the trip can carry on with GPS only.
  const startCapture = useCallback(async () => {
    const startId = ++startIdRef.current;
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
      subscriptionRef.current = Accelerometer.addListener(({ x, y, z }) => {
        // The backend rejects the whole trip if one value isn't a real number
        if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;
        readingsRef.current.push({
          // The sensor's own timestamp counts from when the phone was switched on,
          // not clock time, so use the phone's clock like the GPS readings do.
          recorded_at: new Date().toISOString(),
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

    setSensorUnavailable(false);
    setIsCapturing(true);
    return true;
  }, []);


  // If the screen closes, make sure the listener is switched off
  useEffect(() => {
    return () => {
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
    getReadings: useCallback(() => [...readingsRef.current], []),
    startCapture,
    stopCapture,
  };
}
