// A small app-wide notice that trips on the phone may have changed sync
// status (an upload run finished, or History matched trips the backend
// already had). Home and History listen so their lists stay up to date, even
// when the change happened on the other screen.
const listeners = new Set<() => void>();

export function notifyTripsSynced() {
  listeners.forEach((listener) => listener());
}

// Returns a function that stops listening
export function onTripsSynced(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
