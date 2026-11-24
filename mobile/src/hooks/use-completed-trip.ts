import { useCallback, useEffect, useRef, useState } from 'react';

import { useAuth } from '@/auth/auth-provider';
import { fetchCompletedTrip, TripNotFoundError } from '@/services/trips-api';
import type { CompletedTrip } from '@/types/trip';

export type CompletedTripStatus = 'loading' | 'success' | 'not-found' | 'error';

type TripResult =
  | { status: 'success'; trip: CompletedTrip }
  | { status: 'not-found' | 'error' };

// Loads one completed trip by ID for the trip details screen.
// `reload` tries again after an error.
export function useCompletedTrip(tripId: string) {
  const { session } = useAuth();
  const accountId = session?.user.id ?? '';
  const key = `${accountId}:${tripId}`;
  const [snapshot, setSnapshot] = useState<{ key: string; trip: CompletedTrip | null; status: CompletedTripStatus }>(
    () => ({ key, trip: null, status: 'loading' }));
  // The request in flight, so a newer request or closing the screen can cancel it
  const requestRef = useRef<AbortController | null>(null);

  // Starts a request (cancelling any older one). Resolves to null if this
  // request was replaced or cancelled, so its result should be ignored.
  const request = useCallback(async (): Promise<TripResult | null> => {
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;

    try {
      if (!accountId) return { status: 'error' };
      const loaded = await fetchCompletedTrip(tripId, controller.signal, accountId);
      return controller.signal.aborted ? null : { status: 'success', trip: loaded };
    } catch (error) {
      if (controller.signal.aborted) return null;
      if (error instanceof TripNotFoundError) return { status: 'not-found' };
      console.warn('Could not load trip.');
      return { status: 'error' };
    }
  }, [accountId, tripId]);

  const apply = useCallback((result: TripResult | null) => {
    if (!result) return;
    setSnapshot({ key, trip: result.status === 'success' ? result.trip : null, status: result.status });
  }, [key]);

  const reload = useCallback(async () => {
    setSnapshot({ key, trip: null, status: 'loading' });
    apply(await request());
  }, [apply, key, request]);

  // Load when the screen opens; status already starts as 'loading'
  useEffect(() => {
    request().then(apply);
    return () => requestRef.current?.abort();
  }, [apply, request]);

  const visible = snapshot.key === key ? snapshot : { trip: null, status: 'loading' as const };
  return { ...visible, reload };
}

