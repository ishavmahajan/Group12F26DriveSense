import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { Platform } from 'react-native';

// AB#67: records the trip's location while the app is in the background or the
// screen is locked. Needs a development build and "Always" location. In Expo
// Go, starting it fails and the trip records with the foreground watcher instead.
export const TRIP_LOCATION_TASK = 'drivesense-trip-location';

type LocationsListener = (locations: Location.LocationObject[]) => void;

// The trip that is recording right now (set by useGpsCapture)
let listener: LocationsListener | null = null;

// Must run when the app's code loads, not inside a component, so the task
// exists even when iOS wakes the app in the background. (Not on web.)
if (Platform.OS !== 'web') {
  TaskManager.defineTask<{ locations?: Location.LocationObject[] }>(
    TRIP_LOCATION_TASK,
    async ({ data, error }) => {
      if (error) {
        console.warn('Background location error:', error.message);
        return;
      }
      const locations = data?.locations ?? [];
      if (locations.length > 0) listener?.(locations);
    },
  );
}

// Start and stop run one after another, so a quick Stop → Start can't switch
// off the new trip's updates.
let queue: Promise<unknown> = Promise.resolve();
function runInOrder<T>(work: () => Promise<T>): Promise<T> {
  const result = queue.then(work, work);
  queue = result.catch(() => {});
  return result;
}

export function setTripLocationListener(next: LocationsListener | null) {
  listener = next;
}

// Throws if background updates can't start (Expo Go, web, no "Always" access)
export function startTripLocationUpdates() {
  return runInOrder(async () => {
    // Clear any updates left running from an earlier trip
    if (await Location.hasStartedLocationUpdatesAsync(TRIP_LOCATION_TASK)) {
      await Location.stopLocationUpdatesAsync(TRIP_LOCATION_TASK);
    }
    await Location.startLocationUpdatesAsync(TRIP_LOCATION_TASK, {
      accuracy: Location.Accuracy.High,
      timeInterval: 1000, // about one reading per second (Android)
      distanceInterval: 0, // don't wait for the phone to move
      activityType: Location.ActivityType.AutomotiveNavigation,
      pausesUpdatesAutomatically: false, // keep recording at red lights
      showsBackgroundLocationIndicator: true, // iOS blue location pill
      // Android shows this notification while the trip records in the background
      foregroundService: {
        notificationTitle: 'DriveSense is recording your trip',
        notificationBody: 'Your location is recorded until you stop the trip.',
      },
    });
  });
}

// Never throws. Safe to call when nothing is running.
export function stopTripLocationUpdates() {
  listener = null;
  return runInOrder(async () => {
    try {
      if (await Location.hasStartedLocationUpdatesAsync(TRIP_LOCATION_TASK)) {
        await Location.stopLocationUpdatesAsync(TRIP_LOCATION_TASK);
      }
    } catch (error) {
      console.warn('Could not stop background location:', error);
    }
  });
}