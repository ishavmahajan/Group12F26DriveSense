import { supabase } from '@/auth/supabase';
import { createAuthenticatedRequest } from './authenticated-request';

export async function authenticatedFetch(url: string, init?: RequestInit, expectedAccountId?: string) {
  if (!supabase) throw new Error('Sign-in is not configured.');
  return createAuthenticatedRequest(supabase.auth)(url, init, expectedAccountId);
}
