import 'react-native-url-polyfill/auto';
import { createClient, processLock } from '@supabase/supabase-js';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const key = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
export const authConfigured = Boolean(url && key);

const storage = {
  getItem: (name: string) => Platform.OS === 'web'
    ? Promise.resolve(globalThis.localStorage?.getItem(name) ?? null)
    : SecureStore.getItemAsync(name),
  setItem: (name: string, value: string) => Platform.OS === 'web'
    ? Promise.resolve(globalThis.localStorage?.setItem(name, value))
    : SecureStore.setItemAsync(name, value),
  removeItem: (name: string) => Platform.OS === 'web'
    ? Promise.resolve(globalThis.localStorage?.removeItem(name))
    : SecureStore.deleteItemAsync(name),
};

// Only the public project key belongs in the mobile bundle, never a service role key.
export const supabase = authConfigured ? createClient(url!, key!, {
  auth: { storage, persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, lock: processLock },
}) : null;
