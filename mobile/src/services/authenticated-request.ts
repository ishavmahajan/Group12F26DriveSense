// Kept independent of the UI so account isolation can be tested without a device.
type AuthClient = {
  getSession: () => Promise<{ data: { session: { access_token: string; user: { id: string } } | null }; error: unknown }>;
};
export function createAuthenticatedRequest(auth: AuthClient, request: typeof fetch = fetch) {
  return async (url: string, init: RequestInit = {}, expectedAccountId?: string) => {
    // getSession refreshes expired access tokens using the persisted refresh token.
    const { data: { session }, error } = await auth.getSession();
    if (error || !session) throw new Error('Please sign in again to access your trips.');
    if (expectedAccountId && session.user.id !== expectedAccountId) {
      throw new Error('This trip belongs to another account. Sign in to that account to upload it.');
    }
    if (init.signal?.aborted) throw new Error('Request cancelled.');
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${session.access_token}`);
    const response = await request(url, { ...init, headers });
    if (response.status === 401) throw new Error('Your session was rejected. Please sign in again.');
    return response;
  };
}
