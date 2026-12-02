import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

function load(file, imports = {}, globals = {}) {
  const exports = {};
  const code = ts.transpileModule(readFileSync(new URL(`../src/${file}.ts`, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(code, { exports, require(name) {
    if (!(name in imports)) throw Error(`Unexpected import: ${name}`);
    return imports[name];
  }, console: { log() {}, warn() {} }, __DEV__: false, setInterval, clearInterval, Date, Headers, Response, ...globals });
  return exports;
}
const connection = load('services/upload-connection', { './reconnect-detector': load('services/reconnect-detector') });
const errors = load('services/upload-errors'), saver = load('services/save-recorded-trip');
const online = { isConnected: true, isInternetReachable: true }, offline = { isConnected: false, isInternetReachable: false };
const settle = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };

// Run the actual hook and saver with native subscriptions and a small hook
// scheduler replaced. Physical OS event delivery still needs a device check.
function fixture({ upload = async () => { throw Error('offline'); }, initialRead, recording = false } = {}) {
  const slots = [], effects = [], networkListeners = new Set(), appListeners = new Set();
  const attempts = [], synced = [], locals = new Map();
  let cursor = 0, scheduled = false, dead = false, owner = 'A', active = 'active';
  let networkState = offline, delayedRead = initialRead, current, ids = 0, notices = 0;
  const durationLimit = 7200000;
  const stops = [];
  const intervals = new Set();
  const capture = {
    startedAt: '2026-11-23T10:00:00.000Z',
    endedAt: recording ? null : '2026-11-23T10:01:00.000Z',
    readings: [],
    isRecording: recording,
    stopCapture() {
      stops.push('gps');
      capture.endedAt = new Date(now).toISOString();
      capture.isRecording = false;
      schedule();
    },
  };
  let now = Date.parse(capture.startedAt);
  const changed = (a, b) => !a || !b || a.length !== b.length || a.some((v, i) => !Object.is(v, b[i]));
  const schedule = () => { if (!scheduled && !dead) { scheduled = true; queueMicrotask(() => { scheduled = false; if (!dead) render(); }); } };
  const memo = (fn, deps) => { const i = cursor++, old = slots[i]; if (!old || changed(old.deps, deps)) slots[i] = { value: fn(), deps }; return slots[i].value; };
  const effect = (fn, deps) => { const i = cursor++, old = slots[i]; if (!old || changed(old.deps, deps)) {
    slots[i] = { deps, cleanup: old?.cleanup }; effects.push(() => { slots[i].cleanup?.(); slots[i].cleanup = fn(); });
  } };
  const react = {
    useRef(value) { const i = cursor++; return slots[i] ?? (slots[i] = { current: value }); },
    useState(value) { const i = cursor++; if (!slots[i]) slots[i] = { value: typeof value === 'function' ? value() : value };
      return [slots[i].value, next => { const v = typeof next === 'function' ? next(slots[i].value) : next;
        if (!Object.is(v, slots[i].value)) { slots[i].value = v; schedule(); } }]; },
    useMemo: memo, useCallback(fn, deps) { return memo(() => fn, deps); }, useEffect: effect, useLayoutEffect: effect,
  };
  const network = {
    getNetworkStateAsync: () => { const pending = delayedRead; delayedRead = null; return pending ? pending.promise : Promise.resolve(networkState); },
    addNetworkStateListener(fn) { networkListeners.add(fn); return { remove: () => networkListeners.delete(fn) }; },
  };
  const AppState = { get currentState() { return active; }, addEventListener(_, fn) { appListeners.add(fn); return { remove: () => appListeners.delete(fn) }; } };
  const motion = { readings: [], getMetadata: () => ({}), getReadings: () => [],
    stopCapture() { stops.push('motion'); }, async startCapture() {} };
  const { useTripSession } = load('hooks/use-trip-session', {
    react, 'expo-crypto': { randomUUID: () => `client-${++ids}` }, 'expo-network': network, 'react-native': { AppState },
    '@/auth/account-activity': { beginAccountActivity: () => () => {} },
    '@/hooks/use-gps-capture': { useGpsCapture: () => capture },
    '@/hooks/use-location-permission': { useLocationPermission: () => ({}) },
    '@/hooks/use-motion-capture': { useMotionCapture: () => motion },
    '@/hooks/use-recording-account': { useRecordingAccountId: () => owner },
    '@/services/trip-service': {
      buildTripPayload: ({ startedAt, endedAt }) => endedAt && {
        start_time: startedAt, end_time: new Date(Math.min(Date.parse(endedAt), Date.parse(startedAt) + durationLimit)).toISOString(),
        readings: [], motion_readings: [],
      },
      async submitTrip(trip, id, account) { attempts.push({ trip, id, account }); return upload(attempts.length); } },
    '@/services/save-recorded-trip': saver, '@/services/trip-upload-plan': { MAX_TRIP_DURATION_MS: durationLimit, tripTimingWarning: () => null }, '@/services/upload-connection': connection, '@/services/upload-errors': errors,
    '@/services/trip-sync-events': { notifyTripsSynced: () => { notices++; } },
    '@/storage/local-trips': { listLocalTrips: async () => [], async saveLocalTrip(account, trip, id) {
      const key = `${account}/${trip.start_time}`; if (!locals.has(key)) locals.set(key, { clientTripId: id }); return locals.get(key);
    }, async markLocalTripSynced(...args) { synced.push(args); } },
    '@/utils/trip-metrics': Object.fromEntries(['distanceKm', 'formatClock', 'formatDistanceKm', 'formatSpeedKmh', 'liveSpeedKmh'].map(name => [name, () => 0])),
  }, {
    Date: class extends Date { static now() { return now; } },
    setInterval(fn) { intervals.add(fn); return fn; },
    clearInterval(fn) { intervals.delete(fn); },
  });
  function render() { cursor = 0; current = useTripSession(); while (effects.length) effects.shift()(); }
  render();
  return { attempts, synced, locals, stops, current: () => current, notices: () => notices,
    advance(ms, tick = true) { now += ms; if (tick) [...intervals].forEach(fn => fn()); },
    network(state) { networkState = state; [...networkListeners].forEach(fn => fn(state)); },
    app(state) { active = state; [...appListeners].forEach(fn => fn(state)); },
    silentNetwork(state) { networkState = state; }, delayRead(value) { delayedRead = value; }, account(value) { owner = value; render(); },
    dispose() { dead = true; for (const slot of slots) slot?.cleanup?.(); },
    listeners: () => networkListeners.size + appListeners.size,
  };
}

test('the recording clock stops both sensors once and saves at the two-hour deadline', async () => {
  const f = fixture({ recording: true, upload: async () => 'server-trip' });
  f.advance(7199999);
  await settle();
  assert.equal(f.current().isRecording, true);

  f.advance(1);
  await settle();
  assert.deepEqual(f.stops, ['motion', 'gps']);
  assert.equal(f.current().reachedDurationLimit, true);
  assert.equal(f.current().saveStatus, 'saved');
  assert.equal(f.attempts.length, 1);
  f.dispose();
});

test('returning from background stops an overdue recording even when the timer was suspended', async () => {
  const f = fixture({ recording: true, upload: async () => 'server-trip' });
  f.app('background');
  f.advance(7205000, false);
  assert.equal(f.current().isRecording, true);

  f.app('active');
  await settle();
  assert.deepEqual(f.stops, ['motion', 'gps']);
  assert.equal(f.attempts[0].trip.end_time, '2026-11-23T12:00:00.000Z');
  f.dispose();
});

test('the stopped Home trip uploads on reconnect with its saved ID and no duplicate online uploads', async () => {
  const f = fixture({ upload: async n => { if (n === 1) throw Error('offline'); return 'server-trip'; } });
  await settle();
  assert.equal(f.current().saveStatus, 'failed');
  assert.equal(f.current().currentSavedTripId, null);
  f.network(online);
  await settle();
  assert.equal(f.current().saveStatus, 'saved');
  assert.equal(f.current().currentSavedTripId, 'server-trip');
  assert.equal(f.attempts.length, 2);
  assert.equal(f.attempts[0].id, f.attempts[1].id); assert.equal(f.attempts[1].account, 'A');
  assert.equal(f.locals.size, 1); assert.equal(f.synced.length, 1); assert.equal(f.notices(), 1);
  f.network(online); f.current().retrySave(); await settle(); assert.equal(f.attempts.length, 2); f.dispose();
});

test('reconnect during upload survives failure and manual Retry cannot overlap recovery', async () => {
  const first = deferred(), second = deferred(), f = fixture({ upload: n => n === 1 ? first.promise : second.promise });
  await settle(); f.network(online); await settle(); assert.equal(f.attempts.length, 1);
  first.reject(Error('connection lost')); await settle(); assert.equal(f.attempts.length, 2);
  f.current().retrySave(); f.network(online); await settle(); assert.equal(f.attempts.length, 2);
  second.resolve('server-trip'); await settle(); assert.equal(f.current().saveStatus, 'saved'); f.dispose();
});

test('foreground online recovers a stopped trip after Settings missed the network event', async () => {
  const f = fixture({ upload: async n => { if (n === 1) throw Error('offline'); return 'server-trip'; } });
  await settle(); f.app('inactive'); f.app('background'); f.silentNetwork(online); f.app('active');
  await settle(); assert.equal(f.current().saveStatus, 'saved'); assert.equal(f.attempts.length, 2); f.dispose();
});

test('reconnect does not retry rejected authentication, wrong-account or invalid-data uploads', async () => {
  for (const kind of ['sign-in-required', 'other-account', 'rejected']) {
    const f = fixture({ upload: async () => { throw errors.uploadFailure('refused', kind); } });
    await settle(); f.network(online); f.app('background'); f.app('active'); await settle();
    assert.equal(f.attempts.length, 1, kind); f.dispose();
  }
});

test('a failed recovery does not loop online and cannot upload the old trip under another account', async () => {
  const f = fixture(); await settle(); f.network(online); await settle(); assert.equal(f.attempts.length, 2);
  f.network(online); await settle(); assert.equal(f.attempts.length, 2);
  f.account('B'); await settle(); f.network(offline); f.network(online); await settle();
  assert.equal(f.attempts.length, 2); f.dispose();
});

test('unmount removes listeners and ignores a delayed initial snapshot', async () => {
  const read = deferred(), f = fixture({ initialRead: read }); await settle();
  f.dispose(); assert.equal(f.listeners(), 0); read.resolve(online); await settle(); assert.equal(f.attempts.length, 1);
});


test('a stale initial snapshot cannot invent a second reconnect', async () => {
  const read = deferred(), f = fixture({ initialRead: read }); await settle();
  f.network(offline); f.network(online); await settle(); assert.equal(f.attempts.length, 2);
  read.resolve(offline); await settle(); f.network(online); await settle();
  assert.equal(f.attempts.length, 2); f.dispose();
});

test('a foreground network event can replace the snapshot and triggers recovery only once', async () => {
  const f = fixture(); await settle(); f.network(online); await settle(); assert.equal(f.attempts.length, 2);
  f.app('background'); f.silentNetwork(offline);
  const read = deferred(); f.delayRead(read); f.app('active'); f.network(online); await settle();
  assert.equal(f.attempts.length, 3); read.resolve(online); await settle();
  assert.equal(f.attempts.length, 3); f.dispose();
});

test('background reconnect waits for foreground instead of starting an upload while inactive', async () => {
  const f = fixture(); await settle(); f.app('background'); f.network(online); await settle();
  assert.equal(f.attempts.length, 1); f.app('active'); await settle(); assert.equal(f.attempts.length, 2); f.dispose();
});

test('the current-trip failure retains a safe reason that Home can display', async () => {
  const f = fixture({ upload: async () => { throw Object.assign(new Error('private error body'), { kind: 'rejected', status: 400, uploadStage: 'create' }); } });
  await settle(); assert.equal(f.current().saveStatus, 'failed');
  assert.match(f.current().saveError, /Starting upload.*400/);
  assert.equal(f.current().saveError.includes('private error body'), false); f.dispose();
});


test('the actual auth refresh network failure can recover on reconnect without a sign-out', async () => {
  const { createAuthenticatedRequest } = load('services/authenticated-request');
  let connected = false, sent = 0;
  const request = createAuthenticatedRequest({ async getSession() {
    return connected ? { data: { session: { access_token: 'fresh', user: { id: 'A' } } }, error: null }
      : { data: { session: null }, error: { name: 'AuthRetryableFetchError' } };
  } }, async () => { sent++; return new Response('{}'); });
  const f = fixture({ upload: async () => { await request('/trip-uploads', {}, 'A'); return 'server-trip'; } });
  await settle(); assert.equal(f.current().saveStatus, 'failed'); assert.match(f.current().saveError, /Session refresh/);
  connected = true; f.network(online); await settle();
  assert.equal(f.current().saveStatus, 'saved'); assert.equal(sent, 1); assert.equal(f.attempts.length, 2); f.dispose();
});
