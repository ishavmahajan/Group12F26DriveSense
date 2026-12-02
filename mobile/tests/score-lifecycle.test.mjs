import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

function compile(file, imports = {}) {
  let text = ts.transpileModule(readFileSync(new URL(`../src/services/${file}.ts`, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  for (const [name, url] of Object.entries(imports)) text = text.replaceAll(`'${name}'`, `'${url}'`);
  return `data:text/javascript;base64,${Buffer.from(text).toString('base64')}`;
}
const contractUrl = compile('score-contract');
const { parseTripScore, needsVersionUpgrade, scoringStatusLabel } = await import(contractUrl);
const { createScoreApi } = await import(compile('score-api', { './score-contract': contractUrl }));
const { createScoreMonitor } = await import(compile('score-monitor'));
const { createAuthenticatedRequest } = await import(compile('authenticated-request'));
const id = '11111111-1111-4111-8111-111111111111', other = '22222222-2222-4222-8222-222222222222';
const pending = () => ({ trip_id: id, scoring_status: 'pending', score: null });
function sufficient() {
  return { trip_id: id, scoring_status: 'completed', score: { trip_id: id, value: 98, source: 'rule_based', scored_at: '2026-11-23T01:00:00Z',
    details: { engine_version: 'drivesense-v1', rule_version: 'rules-v1-proposed', status: 'sufficient', reasons: [],
      deductions: { acceleration: 2, braking: 0, speeding: 0, total: 2 },
      coverage: { distance_km: 1, gps_fraction: 1, motion_fraction: 1, road_limit_fraction: 1 }, events: [] } } };
}
function insufficient() {
  const score = sufficient().score; score.value = null;
  score.details.status = 'insufficient_data'; score.details.reasons = ['motion_preparation_required'];
  score.details.coverage.motion_fraction = null;
  return { trip_id: id, scoring_status: 'insufficient_data', score: null, assessment: score };
}
const settled = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
function fakeClock() {
  let now = 0, next = 0; const timers = new Map();
  return { now: () => now, set(fn, delay) { const key = ++next; timers.set(key, { fn, due: now + delay }); return key; },
    clear(key) { timers.delete(key); }, async advance(ms) {
      const end = now + ms;
      for (;;) { const match = [...timers].filter(([, timer]) => timer.due <= end).sort((a, b) => a[1].due - b[1].due)[0];
        if (!match) break; timers.delete(match[0]); now = match[1].due; match[1].fn(); await settled(); }
      now = end; await settled();
    }, size: () => timers.size };
}
function fixture(api = {}) {
  const clock = fakeClock(), views = [], calls = [];
  const monitor = createScoreMonitor({ async load(signal) { calls.push(['GET', signal]); return pending(); },
    async request(action, signal) { calls.push([action, signal]); return pending(); }, ...api }, view => views.push(view), clock);
  return { clock, views, calls, monitor, view: () => views.at(-1) };
}

test('real, legacy and insufficient assessments retain explicit source and null semantics', () => {
  assert.equal(parseTripScore(sufficient(), id).score.value, 98);
  assert.equal(parseTripScore(insufficient(), id).assessment.value, null);
  for (const source of ['mock', 'external']) {
    const score = { ...sufficient().score, source }; delete score.details;
    assert.equal(parseTripScore({ trip_id: id, scoring_status: 'completed', score }, id).score.source, source);
    assert.equal(needsVersionUpgrade(score), true);
  }
  assert.equal(needsVersionUpgrade(sufficient().score), true);
  const gps = sufficient();
  gps.score.details.rule_version = 'rules-v4-gps-speeding';
  gps.score.details.gps_smoothness = { acceleration_events: 1, braking_events: 0 };
  gps.score.details.coverage.motion_fraction = 0;
  assert.equal(parseTripScore(gps, id).score.value, 98);
  assert.equal(needsVersionUpgrade(gps.score), false);
  gps.score.details.rule_version = 'rules-v3-gps-70';
  assert.equal(needsVersionUpgrade(parseTripScore(gps, id).score), true);
  assert.equal(scoringStatusLabel('failed'), 'Scoring failed · trip saved');
});

test('malformed and wrong-trip responses cannot become displayed scores', () => {
  const bad = [null, { ...pending(), trip_id: other }, { ...pending(), score: 100 }, { ...pending(), scoring_status: 'unknown' }];
  for (const mutate of [v => { v.score.value = NaN; }, v => { v.score.value = 101; }, v => { v.score.trip_id = other; },
    v => { v.score.details.coverage.motion_fraction = 2; }, v => { v.score.details.events = [{ type: 'fake' }]; },
    v => { v.score.details.deductions.total = 99; }, v => { v.score.details.reasons = ['missing_data']; }]) {
    const value = sufficient(); mutate(value); bad.push(value);
  }
  const falseInsufficient = insufficient(); falseInsufficient.assessment.value = 100; bad.push(falseInsufficient);
  for (const value of bad) assert.throws(() => parseTripScore(value, id));
});

test('score API pins every GET and explicit action to the original account and server ID', async () => {
  const calls = [];
  const api = createScoreApi(async (url, init, account) => {
    calls.push({ url, init, account });
    return Response.json(init.method === 'GET' ? insufficient() : { trip_id: id, scoring_status: 'pending' }, { status: init.method === 'GET' ? 200 : 202 });
  }, 'https://backend.example', 'account-a', id);
  const signal = new AbortController().signal;
  assert.equal((await api.load(signal)).scoring_status, 'insufficient_data');
  await api.request('retry', signal); await api.request('rescore', signal);
  assert.deepEqual(calls.map(call => call.url), [`https://backend.example/trips/${id}/score`, `https://backend.example/trips/${id}/score/retry`, `https://backend.example/trips/${id}/score/rescore`]);
  assert.ok(calls.every(call => call.account === 'account-a' && call.init.signal === signal && call.init.body === undefined));
});

test('invalid IDs never reach networking and action acknowledgements must match the trip', async () => {
  await assert.rejects(createScoreApi(() => assert.fail(), '', 'a', 'bad').load(new AbortController().signal));
  const api = createScoreApi(async () => Response.json({ trip_id: other, scoring_status: 'pending' }), '', 'a', id);
  await assert.rejects(api.request('retry', new AbortController().signal), /acknowledgement/);
});

test('account switch and rejected authentication never use a replacement account token', async () => {
  let current = { access_token: 'a-token', user: { id: 'account-a' } }, calls = 0;
  const auth = { getSession: async () => ({ data: { session: current }, error: null }) };
  const request = createAuthenticatedRequest(auth, async (_url, init) => {
    calls++; assert.equal(init.headers.get('Authorization'), 'Bearer a-token'); return Response.json(pending());
  });
  const api = createScoreApi(request, '', 'account-a', id);
  await api.load(new AbortController().signal);
  current = { access_token: 'b-token', user: { id: 'account-b' } };
  await assert.rejects(api.load(new AbortController().signal), error => error.kind === 'other-account');
  assert.equal(calls, 1);
  current = null;
  await assert.rejects(api.request('retry', new AbortController().signal), error => error.kind === 'sign-in-required');
});

test('provider details stay private and response size is bounded', async () => {
  const api = createScoreApi(async () => new Response('private database details', { status: 503 }), '', 'a', id);
  await assert.rejects(api.load(new AbortController().signal), error => !error.message.includes('private'));
  const huge = createScoreApi(async () => new Response('x'.repeat(3 * 1024 * 1024 + 1)), '', 'a', id);
  await assert.rejects(huge.load(new AbortController().signal), /too large/);
});

test('automatic polling performs twelve GETs five seconds apart and never submits scoring', async () => {
  const f = fixture(); f.monitor.start(); await settled();
  assert.equal(f.calls.length, 1); await f.clock.advance(4999); assert.equal(f.calls.length, 1);
  await f.clock.advance(55001); assert.equal(f.calls.length, 12);
  assert.ok(f.calls.every(call => call[0] === 'GET')); assert.equal(f.view().exhausted, true);
  assert.equal(f.clock.size(), 0); await f.clock.advance(60000); assert.equal(f.calls.length, 12);
});

test('terminal completed, insufficient and failed outcomes stop polling', async () => {
  for (const value of [sufficient(), insufficient(), { ...pending(), scoring_status: 'failed', failure_code: 'timeout' }]) {
    let loads = 0; const f = fixture({ async load() { loads++; return value; } });
    f.monitor.start(); await settled(); await f.clock.advance(60000);
    assert.equal(loads, 1); assert.deepEqual(f.view().result, value);
  }
});

test('blur, background or offline stop aborts in-flight reads and ignores late results', async () => {
  let resolve, signal; const held = new Promise(done => { resolve = done; });
  const f = fixture({ async load(value) { signal = value; return held; } });
  f.monitor.start(); await settled(); f.monitor.stop('Offline.');
  assert.equal(signal.aborted, true); resolve(sufficient()); await settled();
  assert.equal(f.view().result, null); assert.equal(f.view().message, 'Offline.'); assert.equal(f.clock.size(), 0);
});

test('resume or fresh monitor reloads by saved ID and ignores an earlier generation', async () => {
  let release; let loads = 0;
  const held = new Promise(resolve => { release = resolve; });
  const f = fixture({ async load() { return ++loads === 1 ? held : insufficient(); } });
  f.monitor.start(); f.monitor.stop(); f.monitor.start(); await settled();
  release(sufficient()); await settled(); assert.equal(f.view().result.scoring_status, 'insufficient_data');
  const restarted = fixture({ async load() { return sufficient(); } }); restarted.monitor.start(); await settled();
  assert.equal(restarted.view().result.score.value, 98);
});

test('duplicate taps do not overlap reads or explicit retries', async () => {
  let release; const held = new Promise(resolve => { release = resolve; }); let posts = 0;
  const f = fixture({ async request() { posts++; return held; } });
  f.monitor.start(); await settled(); f.monitor.request('retry'); f.monitor.request('retry'); f.monitor.refresh();
  assert.equal(posts, 1); release(pending()); await settled();
  assert.equal(f.view().busy, false); await f.clock.advance(5000); assert.equal(f.calls.length, 2);
});

test('Retry-After blocks action repeats across refocus and never automatically retries POST', async () => {
  const api = createScoreApi(async () => new Response('', { status: 429, headers: { 'Retry-After': '120' } }), '', 'a', id);
  let posts = 0; const f = fixture({ async request(action, signal) { posts++; return api.request(action, signal); } });
  f.monitor.start(); await settled(); f.monitor.request('retry');
  // Response body processing adds asynchronous turns beyond pure promises.
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(posts, 1); assert.match(f.view().message, /wait/);
  f.monitor.stop(); f.monitor.start(); await settled(); f.monitor.request('retry'); await settled(); assert.equal(posts, 1);
  await f.clock.advance(120000); f.monitor.request('retry'); await new Promise(resolve => setImmediate(resolve)); assert.equal(posts, 2);
});

test('ten-second timeout releases loading and stale responses cannot change the view', async () => {
  let release, signal; const held = new Promise(resolve => { release = resolve; });
  const f = fixture({ async load(value) { signal = value; return held; } });
  f.monitor.start(); await f.clock.advance(10000); assert.equal(signal.aborted, true); assert.equal(f.view().busy, false);
  assert.match(f.view().message, /timed out/); release(sufficient()); await settled(); assert.equal(f.view().result, null);
});

test('session expiry clears cached assessments; connection errors stop without losing upload state', async () => {
  let error; const f = fixture({ async load() { if (error) throw error; return sufficient(); } });
  f.monitor.start(); await settled(); assert.equal(f.view().result.score.value, 98);
  error = Object.assign(new Error('private'), { kind: 'sign-in-required' }); f.monitor.refresh(); await settled();
  assert.equal(f.view().result, null); assert.match(f.view().message, /sign in/); assert.equal(f.clock.size(), 0);
  error = new TypeError('network private details'); f.monitor.refresh(); await settled();
  assert.match(f.view().message, /connection/); assert.ok(!JSON.stringify(f.view()).includes('private')); assert.equal(f.clock.size(), 0);
});
