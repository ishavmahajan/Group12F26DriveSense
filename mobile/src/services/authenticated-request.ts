// Kept independent of the UI so account isolation can be tested without a device.
type AuthClient = {
  getSession: () => Promise<{ data: { session: { access_token: string; user: { id: string } } | null }; error: unknown }>;
};
// Errors carry a `kind` so callers (e.g. trip uploads) can tell a sign-in
// problem from a connection problem. The messages stay the same.
const authFailure = (message: string, kind: 'sign-in-required' | 'other-account') =>
  Object.assign(new Error(message), { kind });

export function createAuthenticatedRequest(auth: AuthClient, request: typeof fetch = fetch) {
  return async (url: string, init: RequestInit = {}, expectedAccountId?: string) => {
    if (init.signal?.aborted) throw new Error('Request cancelled.');
    // A transient refresh/network failure does not prove the session expired.
    // Keep it retryable on reconnect, while real auth rejection still requires sign-in.
    const retryableRefresh = (error: unknown) => !!error && typeof error === 'object' &&
      (error as { name?: string }).name === 'AuthRetryableFetchError';
    const temporaryRefresh = () => Object.assign(new Error('Could not refresh the session. Retry when connected.'), { kind: 'temporary', code: 'session_refresh_unavailable' });
    let result: Awaited<ReturnType<AuthClient['getSession']>>;
    try { result = await auth.getSession(); }
    catch (error) { if (retryableRefresh(error)) throw temporaryRefresh(); throw error; }
    if (init.signal?.aborted) throw new Error('Request cancelled.');
    const { data: { session }, error } = result;
    if (retryableRefresh(error)) throw temporaryRefresh();
    if (error || !session) throw authFailure('Please sign in again to access your trips.', 'sign-in-required');
    if (expectedAccountId && session.user.id !== expectedAccountId) {
      throw authFailure('This trip belongs to another account. Sign in to that account to upload it.', 'other-account');
    }
    if (init.signal?.aborted) throw new Error('Request cancelled.');
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${session.access_token}`);
    const response = await request(url, { ...init, headers });
    if (response.status === 401) throw authFailure('Your session was rejected. Please sign in again.', 'sign-in-required');
    return response;
  };
}

