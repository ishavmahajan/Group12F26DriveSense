import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';

import { listLocalTrips } from '@/storage/local-trips';
import type { LocalTripSummary } from '@/types/local-trip';

// This account's trips that are stored on the phone but not uploaded yet.
// Reloads every time the screen comes into focus, so a trip stopped on Home
// shows up when you switch to History. `reload` is for pull-to-refresh.
export function useLocalPendingTrips(accountId: string) {
  const [snapshot, setSnapshot] = useState<{ accountId: string; trips: LocalTripSummary[] }>(() => ({ accountId, trips: [] }));

  const load = useCallback(
    () =>
      listLocalTrips(accountId, 'pending').catch((error) => {
        console.warn('Could not read pending trips on the phone:', error);
        return [] as LocalTripSummary[];
      }),
    [accountId],
  );

  useFocusEffect(
    useCallback(() => {
      let active = true;
      load().then((trips) => {
        if (active) setSnapshot({ accountId, trips });
      });
      return () => {
        active = false;
      };
    }, [accountId, load]),
  );

  const reload = useCallback(async () => {
    const trips = await load();
    setSnapshot(old => old.accountId === accountId ? { accountId, trips } : old);
  }, [accountId, load]);

  return { pendingTrips: snapshot.accountId === accountId ? snapshot.trips : [], reload };
}

