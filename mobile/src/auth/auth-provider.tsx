import type { Session } from '@supabase/supabase-js';
import { createContext, useContext, useEffect, useState, type PropsWithChildren } from 'react';
import { AppState } from 'react-native';
import { supabase } from './supabase';

type AuthState = { session: Session | null; loading: boolean; error: string | null };
const AuthContext = createContext<AuthState>({ session: null, loading: true, error: null });
export const useAuth = () => useContext(AuthContext);

export function AuthProvider({ children }: PropsWithChildren) {
  const [state, setState] = useState<AuthState>({ session: null, loading: true, error: null });
  useEffect(() => {
    const client = supabase;
    if (!client) {
      setState({ session: null, loading: false, error: 'Sign-in is not configured. Set the Supabase public environment variables.' });
      return;
    }
    let alive = true;
    let receivedEvent = false;
    const { data: { subscription } } = client.auth.onAuthStateChange((_event, session) => {
      receivedEvent = true;
      if (alive) setState({ session, loading: false, error: null });
    });
    client.auth.getSession().then(({ data, error }) => {
      if (alive && !receivedEvent) setState({ session: data.session, loading: false, error: error ? 'Could not restore your session. Please sign in again.' : null });
    }).catch(() => {
      if (alive && !receivedEvent) setState({ session: null, loading: false, error: 'Could not restore your session. Please sign in again.' });
    });
    const refresh = (status: string | null | undefined) => {
      if (status === 'active') client.auth.startAutoRefresh();
      else client.auth.stopAutoRefresh();
    };
    refresh(AppState.currentState);
    const listener = AppState.addEventListener('change', refresh);
    return () => { alive = false; subscription.unsubscribe(); listener.remove(); client.auth.stopAutoRefresh(); };
  }, []);
  return <AuthContext.Provider value={state}>{children}</AuthContext.Provider>;
}
