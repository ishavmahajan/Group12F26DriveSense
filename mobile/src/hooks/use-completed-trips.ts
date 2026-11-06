import { useCallback, useEffect, useRef, useState } from 'react';

import { fetchCompletedTrips } from '@/services/trips-api';
import type { CompletedTrip } from '@/types/trip';

export type CompletedTripsStatus = 'loading' | 'success' | 'error';

type TripsResult = { ok: true; trips: CompletedTrip[] } | { ok: false };

// Loads the driver's completed trips when the screen opens.
// `reload` fetches them again (used by refresh in AB#27).
export function useCompletedTrips() {
  const [trips, setTrips] = useState<CompletedTrip[]>([]);
  const [status, setStatus] = useState<CompletedTripsStatus>('loading');
  // The request in flight, so a newer request or closing the screen can cancel it
  const requestRef = useRef<AbortController | null>(null);

  // Starts a request (cancelling any older one). Resolves to null if this
  // request was replaced or cancelled, so its result should be ignored.
  const request = useCallback(async (): Promise<TripsResult | null> => {
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;

    try {
      const loaded = await fetchCompletedTrips(controller.signal);
      return controller.signal.aborted ? null : { ok: true, trips: loaded };
    } catch (error) {
      if (controller.signal.aborted) return null;
      console.warn('Could not load trips:', error);
      return { ok: false };
    }
  }, []);

  const apply = useCallback((result: TripsResult | null) => {
    if (!result) return;
    if (result.ok) {
      setTrips(result.trips);
      setStatus('success');
    } else {
      setStatus('error');
    }
  }, []);

  const reload = useCallback(async () => {
    setStatus('loading');
    apply(await request());
  }, [apply, request]);

  // First load when the screen opens; status already starts as 'loading'
  useEffect(() => {
    request().then(apply);
    return () => requestRef.current?.abort();
  }, [apply, request]);

  return { trips, status, reload };
}
