import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
function load(file, imports) {
  const exports = {}, code = ts.transpileModule(readFileSync(new URL(`../src/${file}.ts`, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(code, { exports, require(name) { if (!(name in imports)) throw Error(`Unexpected import ${name}`); return imports[name]; }, console: { warn() {} }, AbortController });
  return exports;
}
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
const id = '00000000-0000-4000-8000-000000000001';
const trip = account => ({ trip_id: id, start_time: '2026-11-23T10:00:00Z', end_time: '2026-11-23T10:01:00Z', scoring_status: 'pending', account });
function fixture(kind) {
  const slots = [], effects = [], calls = [];
  let cursor = 0, accountId = 'A', current, scheduled = false, disposed = false;
  const changed = (a, b) => !a || a.length !== b.length || a.some((value, i) => !Object.is(value, b[i]));
  const schedule = () => { if (!scheduled && !disposed) { scheduled = true; queueMicrotask(() => { scheduled = false; if (!disposed) render(); }); } };
  const react = {
    useState(initial) { const i = cursor++; slots[i] ??= { value: typeof initial === 'function' ? initial() : initial };
      return [slots[i].value, next => { slots[i].value = typeof next === 'function' ? next(slots[i].value) : next; schedule(); }]; },
    useRef(initial) { const i = cursor++; return slots[i] ??= { current: initial }; },
    useCallback(fn, deps) { const i = cursor++, old = slots[i]; if (!old || changed(old.deps, deps)) slots[i] = { deps, value: fn }; return slots[i].value; },
    useEffect(fn, deps) { const i = cursor++, old = slots[i]; if (!old || changed(old.deps, deps)) {
      slots[i] = { deps, cleanup: old?.cleanup }; effects.push(() => { slots[i].cleanup?.(); slots[i].cleanup = fn(); }); } },
  };
  const api = { TripNotFoundError: class extends Error {},
    fetchCompletedTrip(_id, signal, owner) { const d = deferred(); calls.push({ ...d, signal, owner }); return d.promise; },
    fetchCompletedTrips(signal, owner) { return api.fetchCompletedTrip(null, signal, owner); } };
  const [file, name] = { detail: ['use-completed-trip', 'useCompletedTrip'], list: ['use-completed-trips', 'useCompletedTrips'], pending: ['use-local-pending-trips', 'useLocalPendingTrips'] }[kind];
  const module = load(`hooks/${file}`, { react, '@/auth/auth-provider': { useAuth: () => ({ session: accountId ? { user: { id: accountId } } : null }) },
    '@/services/trips-api': api, '@/storage/local-trips': { listLocalTrips: owner => api.fetchCompletedTrip(null, null, owner) },
    'expo-router': { useFocusEffect: fn => react.useEffect(fn, [fn]) } });
  function render() { cursor = 0; current = module[name](kind === 'pending' ? accountId : id); while (effects.length) effects.shift()(); }
  render();
  return { calls, view: () => current, account(value) { accountId = value; render(); }, dispose() { disposed = true; for (const slot of slots) slot?.cleanup?.(); } };
}
for (const kind of ['detail', 'list', 'pending']) {
  test(`${kind} clears account A immediately and ignores late A reads after switching to B`, async () => {
    const f = fixture(kind), data = account => kind === 'detail' ? trip(account) : [trip(account)];
    f.calls[0].resolve(data('A')); await settle();
    const visible = () => kind === 'detail' ? f.view().trip : kind === 'list' ? f.view().trips : f.view().pendingTrips;
    assert.equal(kind === 'detail' ? visible().account : visible()[0].account, 'A');
    const oldRead = kind === 'detail' ? f.view().reload() : kind === 'list' ? f.view().refresh() : f.view().reload();
    await settle(); f.account('B');
    assert.equal(kind === 'detail' ? visible() : visible().length, kind === 'detail' ? null : 0);
    assert.equal(f.calls.at(-1).owner, 'B');
    f.calls.at(-1).resolve(data('B')); await settle();
    f.calls[1].resolve(data('A')); await oldRead; await settle();
    assert.equal(kind === 'detail' ? visible().account : visible()[0].account, 'B'); f.dispose();
  });
}
test('signed-out remote loaders make no request', async () => {
  for (const kind of ['detail', 'list']) { const f = fixture(kind); f.account(''); await settle();
    assert.equal(f.calls.length, 1); assert.equal(f.calls[0].signal.aborted, true); f.dispose(); }
});
test('trip API pins reads to the supplied account and rejects a wrong-trip response', async () => {
  const calls = []; let body = { trip: trip('A') };
  const api = load('services/trips-api', { './api-client': { async authenticatedFetch(...args) {
    calls.push(args); return { ok: true, status: 200, json: async () => body };
  } }, '@/config/api': { API_BASE_URL: 'https://backend.test' } });
  await api.fetchCompletedTrip(id, undefined, 'A'); assert.equal(calls[0][2], 'A');
  body = { trips: [trip('A')] }; await api.fetchCompletedTrips(undefined, 'A'); assert.equal(calls[1][2], 'A');
  body = { trip: { ...trip('A'), trip_id: '00000000-0000-4000-8000-000000000002' } };
  await assert.rejects(api.fetchCompletedTrip(id, undefined, 'A'), /unexpected format/);
});
