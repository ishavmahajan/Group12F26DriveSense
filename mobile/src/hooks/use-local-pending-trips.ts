import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';

import { listLocalTrips } from '@/storage/local-trips';
import type { LocalTripSummary } from '@/types/local-trip';

// This account's trips that are stored on the phone but not uploaded yet.
// Reloads every time the screen comes into focus, so a trip stopped on Home
// shows up when you switch to History. `reload` is for pull-to-refresh.
export function useLocalPendingTrips(accountId: string) {
  const [pendingTrips, setPendingTrips] = useState<LocalTripSummary[]>([]);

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
        if (active) setPendingTrips(trips);
      });
      return () => {
        active = false;
      };
    }, [load]),
  );

  const reload = useCallback(async () => {
    setPendingTrips(await load());
  }, [load]);

  return { pendingTrips, reload };
}
