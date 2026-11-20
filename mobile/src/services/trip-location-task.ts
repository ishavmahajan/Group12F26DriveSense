import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { Platform } from 'react-native';

import { createTripLocationController } from '@/services/trip-location-controller';

// AB#67: records the trip's location while the app is in the background or the
// screen is locked. Needs a development build and "Always" location. In Expo
// Go, starting it fails and the trip records with the foreground watcher instead.
export const TRIP_LOCATION_TASK = 'drivesense-trip-location';

// Only the newest recorder owns the native task (see trip-location-controller.ts)
const controller = createTripLocationController<Location.LocationObject>({
  isRunning: () => Location.hasStartedLocationUpdatesAsync(TRIP_LOCATION_TASK),
  start: () =>
    Location.startLocationUpdatesAsync(TRIP_LOCATION_TASK, {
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
    }),
  stop: () => Location.stopLocationUpdatesAsync(TRIP_LOCATION_TASK),
});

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
      controller.deliver(data?.locations ?? []);
    },
  );
}

// Starts background updates for a new trip. Returns the trip's ownership token
// and a promise that rejects if they can't start (Expo Go, web, no "Always").
export function startTripLocationUpdates(
  onLocations: (locations: Location.LocationObject[]) => void,
) {
  return controller.start(onLocations);
}

// Stops the updates if `token` still owns them. Never throws.
export function stopTripLocationUpdates(token: number) {
  return controller.stop(token).catch((error) => {
    console.warn('Could not stop background location:', error);
  });
}
