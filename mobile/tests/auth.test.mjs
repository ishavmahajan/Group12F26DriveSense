import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import ts from 'typescript';

const source = readFileSync(new URL('../src/services/authenticated-request.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext } }).outputText;
const { createAuthenticatedRequest } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
const session = (id = 'account-a', token = 'access-a') => ({ access_token: token, user: { id } });
const auth = (value) => ({ getSession: async () => ({ data: { session: value }, error: null }) });

test('GET, detail and POST requests carry the current token and retain headers/body/signal', async () => {
  const calls = [];
  const request = createAuthenticatedRequest(auth(session()), async (...args) => { calls.push(args); return new Response('{}'); });
  const signal = new AbortController().signal;
  await request('/trips', { signal });
  await request('/trips/trip-1');
  await request('/trips', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"client_trip_id":"stable-id"}' }, 'account-a');
  assert.equal(calls.length, 3);
  for (const [, init] of calls) assert.equal(init.headers.get('Authorization'), 'Bearer access-a');
  assert.equal(calls[0][1].signal, signal);
  assert.equal(calls[2][1].headers.get('Content-Type'), 'application/json');
  assert.equal(calls[2][1].body, '{"client_trip_id":"stable-id"}');
});

test('signed-out and wrong-account uploads never reach the network', async () => {
  const network = () => assert.fail('Request must not reach the network');
  await assert.rejects(createAuthenticatedRequest(auth(null), network)('/trips'), /sign in again/);
  await assert.rejects(createAuthenticatedRequest(auth(session('account-b')), network)('/trips', {}, 'account-a'), /another account/);
});

test('each request obtains the refreshed token rather than caching credentials', async () => {
  let token = 'old';
  const tokens = [];
  const request = createAuthenticatedRequest({ getSession: async () => ({ data: { session: session('account-a', token) }, error: null }) }, async (_url, init) => { tokens.push(init.headers.get('Authorization')); return new Response('{}'); });
  await request('/trips'); token = 'refreshed'; await request('/trips');
  assert.deepEqual(tokens, ['Bearer old', 'Bearer refreshed']);
});

test('401 does not retry a POST or silently clear a potentially newer account', async () => {
  let count = 0;
  const request = createAuthenticatedRequest(auth(session()), async () => { count++; return new Response('{}', { status: 401 }); });
  await assert.rejects(request('/trips', { method: 'POST' }), /session was rejected/);
  assert.equal(count, 1);
});

test('cancelled requests and session retrieval errors never send data', async () => {
  const controller = new AbortController(); controller.abort();
  const network = () => assert.fail('Unexpected request');
  await assert.rejects(createAuthenticatedRequest(auth(session()), network)('/trips', { signal: controller.signal }), /cancelled/);
  await assert.rejects(createAuthenticatedRequest({ getSession: async () => ({ data: { session: null }, error: new Error() }) }, network)('/trips'), /sign in again/);
});

test('Supabase password sign-in, persisted session restore and local sign-out', async () => {
  const stored = new Map();
  const storage = { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value), removeItem: (key) => stored.delete(key) };
  const user = { id: 'account-a', aud: 'authenticated', role: 'authenticated', email: 'driver@example.com', app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() };
  const calls = [];
  const options = { auth: { storage, storageKey: 'test-session', autoRefreshToken: false, detectSessionInUrl: false }, global: { fetch: async (url, init) => {
    calls.push(String(url));
    if (String(url).includes('/logout')) return new Response(null, { status: 204 });
    const body = JSON.parse(init.body);
    if (body.password !== 'correct-password') return new Response(JSON.stringify({ error_code: 'invalid_credentials', msg: 'Invalid login credentials' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
    return new Response(JSON.stringify({ access_token: 'access-a', refresh_token: 'refresh-a', expires_in: 3600, token_type: 'bearer', user }), { headers: { 'Content-Type': 'application/json' } });
  } } };
  const client = createClient('https://test.supabase.co', 'public-key', options);
  const invalid = await client.auth.signInWithPassword({ email: user.email, password: 'wrong' });
  assert.ok(invalid.error);
  const signedIn = await client.auth.signInWithPassword({ email: user.email, password: 'correct-password' });
  assert.equal(signedIn.data.session.user.id, 'account-a');
  assert.ok(stored.has('test-session'));
  const restored = createClient('https://test.supabase.co', 'public-key', options);
  assert.equal((await restored.auth.getSession()).data.session.user.id, 'account-a');
  const events = [];
  const { data: { subscription } } = restored.auth.onAuthStateChange((event, session) => { events.push({ event, session }); });
  assert.equal((await restored.auth.signOut({ scope: 'local' })).error, null);
  assert.equal((await restored.auth.getSession()).data.session, null);
  assert.equal(stored.has('test-session'), false);
  assert.ok(calls.some((url) => url.includes('scope=local')));
  assert.ok(events.some(({ event, session }) => event === 'SIGNED_OUT' && session === null));
  const reopened = createClient('https://test.supabase.co', 'public-key', options);
  assert.equal((await reopened.auth.getSession()).data.session, null);
  await assert.rejects(createAuthenticatedRequest(reopened.auth, () => assert.fail('Signed-out requests must not reach the API'))('/trips'), /sign in again/);
  subscription.unsubscribe();
});
