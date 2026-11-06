import { useCallback, useEffect, useRef, useState } from 'react';

import { fetchCompletedTrip, TripNotFoundError } from '@/services/trips-api';
import type { CompletedTrip } from '@/types/trip';

export type CompletedTripStatus = 'loading' | 'success' | 'not-found' | 'error';

type TripResult =
  | { status: 'success'; trip: CompletedTrip }
  | { status: 'not-found' | 'error' };

// Loads one completed trip by ID for the trip details screen.
// `reload` tries again after an error.
export function useCompletedTrip(tripId: string) {
  const [trip, setTrip] = useState<CompletedTrip | null>(null);
  const [status, setStatus] = useState<CompletedTripStatus>('loading');
  // The request in flight, so a newer request or closing the screen can cancel it
  const requestRef = useRef<AbortController | null>(null);

  // Starts a request (cancelling any older one). Resolves to null if this
  // request was replaced or cancelled, so its result should be ignored.
  const request = useCallback(async (): Promise<TripResult | null> => {
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;

    try {
      const loaded = await fetchCompletedTrip(tripId, controller.signal);
      return controller.signal.aborted ? null : { status: 'success', trip: loaded };
    } catch (error) {
      if (controller.signal.aborted) return null;
      if (error instanceof TripNotFoundError) return { status: 'not-found' };
      console.warn('Could not load trip:', error);
      return { status: 'error' };
    }
  }, [tripId]);

  const apply = useCallback((result: TripResult | null) => {
    if (!result) return;
    setTrip(result.status === 'success' ? result.trip : null);
    setStatus(result.status);
  }, []);

  const reload = useCallback(async () => {
    setStatus('loading');
    apply(await request());
  }, [apply, request]);

  // Load when the screen opens; status already starts as 'loading'
  useEffect(() => {
    request().then(apply);
    return () => requestRef.current?.abort();
  }, [apply, request]);

  return { trip, status, reload };
}
