import { useFocusEffect } from 'expo-router';
import { addNetworkStateListener, getNetworkStateAsync } from 'expo-network';
import { useCallback, useMemo, useState } from 'react';
import { AppState } from 'react-native';

import { useAuth } from '@/auth/auth-provider';
import { API_BASE_URL } from '@/config/api';
import { authenticatedFetch } from '@/services/api-client';
import { isOnline } from '@/services/reconnect-detector';
import { createScoreApi } from '@/services/score-api';
import { createScoreMonitor, emptyScoreView, type ScoreView } from '@/services/score-monitor';
import { onTripsSynced } from '@/services/trip-sync-events';

export function useTripScore(tripId: string) {
  const { session } = useAuth();
  const accountId = session?.user.id ?? '';
  const key = `${accountId}:${tripId}`;
  const [snapshot, setSnapshot] = useState<{ key: string; view: ScoreView }>(() => ({ key, view: emptyScoreView() }));
  const monitor = useMemo(() => createScoreMonitor(createScoreApi(authenticatedFetch, API_BASE_URL, accountId, tripId),
    view => setSnapshot({ key, view })), [accountId, key, tripId]);
  useFocusEffect(useCallback(() => {
    let alive = true, connected = false, foreground = AppState.currentState === 'active', running = false, networkEvent = false;
    const apply = () => {
      const ready = alive && !!accountId && connected && foreground;
      if (ready && !running) { running = true; monitor.start(); }
      else if (!ready) { running = false; monitor.stop(!connected ? 'Offline. Your trip stays saved; reconnect to refresh.' : undefined); }
    };
    const network = addNetworkStateListener(state => { networkEvent = true; connected = isOnline(state); apply(); });
    getNetworkStateAsync().then(state => { if (alive && !networkEvent) { connected = isOnline(state); apply(); } }).catch(() => { if (alive) apply(); });
    const app = AppState.addEventListener('change', state => { foreground = state === 'active'; apply(); });
    const unsubscribe = onTripsSynced(() => { if (running) monitor.refresh(); });
    apply();
    return () => { alive = false; network.remove(); app.remove(); unsubscribe(); monitor.stop(); };
  }, [accountId, monitor]));
  return { ...(snapshot.key === key ? snapshot.view : emptyScoreView()), refresh: monitor.refresh, request: monitor.request };
}
