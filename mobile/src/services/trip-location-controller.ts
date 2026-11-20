// Decides who owns the phone's single background location task (AB#67).
// Kept free of Expo imports so it can be tested in Node (tests/trip-location.test.mjs).
//
// Every start gets a token. Only the newest start owns the task: a stale
// recorder (for example a Home screen that closed while its start was still
// pending) can't stop the task or clear the listener of a newer one.

export type NativeLocationUpdates = {
  isRunning: () => Promise<boolean>;
  start: () => Promise<void>;
  stop: () => Promise<void>;
};

export type TripLocationController<T> = {
  // Starts background updates for a new recorder. `started` rejects if the
  // native start fails or a newer start / this token's stop replaced it.
  start: (onLocations: (locations: T[]) => void) => { token: number; started: Promise<void> };
  // Stops the updates if `token` still owns them; otherwise does nothing.
  stop: (token: number) => Promise<void>;
  // Passes locations from the native task to the current owner, if any.
  deliver: (locations: T[]) => void;
};

export function createTripLocationController<T>(
  native: NativeLocationUpdates,
): TripLocationController<T> {
  let lastToken = 0;
  let ownerToken: number | null = null; // the recorder that owns the task, or none
  let listener: ((locations: T[]) => void) | null = null;

  // Native start and stop calls run one after another, never at the same time
  let queue: Promise<unknown> = Promise.resolve();
  function runInOrder<R>(work: () => Promise<R>): Promise<R> {
    const result = queue.then(work, work);
    queue = result.catch(() => {});
    return result;
  }

  function start(onLocations: (locations: T[]) => void) {
    const token = ++lastToken;
    ownerToken = token; // the newest start owns the task from now on
    listener = onLocations;
    const superseded = () => new Error('Background location start was superseded.');

    const started = runInOrder(async () => {
      if (ownerToken !== token) throw superseded();
      // Clear any updates left running from an earlier trip
      if (await native.isRunning()) await native.stop();
      if (ownerToken !== token) throw superseded();
      await native.start();
      // Replaced while starting: the newer start or this token's stop is
      // already queued after us and will restart or stop the task.
      if (ownerToken !== token) throw superseded();
    });
    return { token, started };
  }

  function stop(token: number) {
    if (ownerToken !== token) return Promise.resolve(); // a newer recorder owns it
    ownerToken = null;
    listener = null;
    return runInOrder(async () => {
      if (ownerToken !== null) return; // someone started again since: leave it running
      if (await native.isRunning()) await native.stop();
    });
  }

  function deliver(locations: T[]) {
    if (locations.length > 0) listener?.(locations);
  }

  return { start, stop, deliver };
}
