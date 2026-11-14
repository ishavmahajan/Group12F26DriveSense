import { useSyncExternalStore } from 'react';

const activities = new Set<symbol>();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());
export function beginAccountActivity() {
  const id = Symbol();
  activities.add(id);
  notify();
  return () => { activities.delete(id); notify(); };
}
export function useAccountBusy() {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  }, () => activities.size > 0, () => false);
}
export const isAccountBusy = () => activities.size > 0;
