import { useCallback, useEffect, useRef, useState } from 'react';

import { fetchTripScore, TripNotFoundError } from '@/services/trips-api';
import type { TripScore } from '@/types/trip';

export type TripScoreLoadStatus = 'loading' | 'success' | 'not-found' | 'error';

export function useTripScore(tripId: string | undefined) {
  const [result, setResult] = useState<TripScore | null>(null);
  const [status, setStatus] = useState<TripScoreLoadStatus>('loading');
  const requestRef = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    requestRef.current?.abort();
    if (!tripId) {
      setStatus('not-found');
      return;
    }
    const controller = new AbortController();
    requestRef.current = controller;
    setStatus('loading');
    try {
      const score = await fetchTripScore(tripId, controller.signal);
      if (!controller.signal.aborted) {
        setResult(score);
        setStatus('success');
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      setResult(null);
      setStatus(error instanceof TripNotFoundError ? 'not-found' : 'error');
    }
  }, [tripId]);

  useEffect(() => {
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    if (!tripId) {
      queueMicrotask(() => {
        if (!controller.signal.aborted) setStatus('not-found');
      });
      return () => controller.abort();
    }
    fetchTripScore(tripId, controller.signal)
      .then((score) => {
        if (!controller.signal.aborted) {
          setResult(score);
          setStatus('success');
        }
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        setResult(null);
        setStatus(error instanceof TripNotFoundError ? 'not-found' : 'error');
      });
    return () => controller.abort();
  }, [tripId]);

  return { result, status, reload: load };
}
