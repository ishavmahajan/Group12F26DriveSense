import { useCallback, useEffect, useRef, useState } from 'react';

import { useAuth } from '@/auth/auth-provider';
import { fetchCompletedTrips } from '@/services/trips-api';
import type { CompletedTrip } from '@/types/trip';

export type CompletedTripsStatus = 'loading' | 'success' | 'error';

type TripsResult = { ok: true; trips: CompletedTrip[] } | { ok: false };

// Loads the driver's completed trips when the screen opens.
// - `reload` starts over with the loading state (used by "Try again").
// - `refresh` keeps the current trips on screen while it loads (pull-to-refresh).
//   If it fails, the old trips stay and `status` becomes 'error'.
export function useCompletedTrips() {
  const { session } = useAuth();
  const accountId = session?.user.id ?? '';
  const [snapshot, setSnapshot] = useState<{ key: string; trips: CompletedTrip[]; status: CompletedTripsStatus; refreshing: boolean }>(
    () => ({ key: accountId, trips: [], status: 'loading', refreshing: false }));
  // The request in flight, so a newer request or closing the screen can cancel it
  const requestRef = useRef<AbortController | null>(null);

  // Starts a request (cancelling any older one). Resolves to null if this
  // request was replaced or cancelled, so its result should be ignored.
  const request = useCallback(async (): Promise<TripsResult | null> => {
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;

    try {
      if (!accountId) return { ok: false };
      const loaded = await fetchCompletedTrips(controller.signal, accountId);
      return controller.signal.aborted ? null : { ok: true, trips: loaded };
    } catch {
      if (controller.signal.aborted) return null;
      console.warn('Could not load trips.');
      return { ok: false };
    }
  }, [accountId]);

  const apply = useCallback((result: TripsResult | null) => {
    if (!result) return;
    setSnapshot(old => ({ key: accountId,
      trips: result.ok ? result.trips : old.key === accountId ? old.trips : [],
      status: result.ok ? 'success' : 'error', refreshing: false }));
  }, [accountId]);

  const reload = useCallback(async () => {
    setSnapshot({ key: accountId, trips: [], status: 'loading', refreshing: false });
    apply(await request());
  }, [accountId, apply, request]);

  const refresh = useCallback(async () => {
    setSnapshot(old => old.key === accountId ? { ...old, refreshing: true } :
      { key: accountId, trips: [], status: 'loading', refreshing: true });
    apply(await request());
  }, [accountId, apply, request]);

  const refreshQuietly = useCallback(async () => {
    apply(await request());
  }, [apply, request]);

  // First load when the screen opens; status already starts as 'loading'
  useEffect(() => {
    request().then(apply);
    return () => requestRef.current?.abort();
  }, [apply, request]);

  const visible = snapshot.key === accountId ? snapshot : { trips: [], status: 'loading' as const, refreshing: false };
  return { ...visible, reload, refresh, refreshQuietly };
}

