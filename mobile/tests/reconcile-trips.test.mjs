import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

// Run the production History matching, local-trip SQL and sync notices.
// Only the Expo bridge is replaced; no Supabase project or keys needed.
function loadTs(path, require = () => { throw new Error('Unexpected import'); }) {
  const source = readFileSync(new URL(path, import.meta.url), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const exports = {};
  vm.runInNewContext(code, { exports, require, console, Date, Map, Set, JSON });
  return exports;
}
const { combineHistoryItems, findConfirmedPendingTrips } = loadTs('../src/services/reconcile-trips.ts');
const { notifyTripsSynced, onTripsSynced } = loadTs('../src/services/trip-sync-events.ts');

// Values built inside the sandboxed module use its own Array/Object, so turn
// them into plain data before comparing
const plain = (value) => JSON.parse(JSON.stringify(value));

const pending = (clientTripId, startTime) => ({
  clientTripId, accountId: 'account-a', status: 'pending', startTime,
  endTime: startTime.replace(':00Z', ':30Z'), gpsReadingCount: 0, serverTripId: null,
  createdAt: startTime, updatedAt: startTime,
});
const uploaded = (tripId, startTime, clientTripId) => ({
  trip_id: tripId, start_time: startTime, end_time: startTime.replace(':00Z', ':30Z'),
  scoring_status: 'pending', ...(clientTripId === undefined ? {} : { client_trip_id: clientTripId }),
});

test('pending trips the backend already has are found by client trip ID', () => {
  const matches = findConfirmedPendingTrips(
    [uploaded('server-1', '2026-11-19T09:00:00Z', 'client-1'), uploaded('server-2', '2026-11-19T08:00:00Z', null)],
    [pending('client-1', '2026-11-19T09:00:00Z'), pending('client-2', '2026-11-19T10:00:00Z')],
  );
  assert.deepEqual(plain(matches), [{ clientTripId: 'client-1', serverTripId: 'server-1' }]);
});

test('History shows a trip the backend already has once, as uploaded, newest first', () => {
  const items = combineHistoryItems(
    [uploaded('server-1', '2026-11-19T09:00:00Z', 'client-1')],
    [pending('client-1', '2026-11-19T09:00:00Z'), pending('client-2', '2026-11-19T10:00:00Z')],
  );
  assert.deepEqual(plain(items.map((item) => [item.kind, item.key])), [
    ['pending', 'local-client-2'],
    ['uploaded', 'server-1'],
  ]);
});

test('matching uses the trip ID, not the start time, when the backend sends IDs', () => {
  // Same start time, different recordings: both are shown
  const items = combineHistoryItems(
    [uploaded('server-1', '2026-11-19T09:00:00Z', 'client-1')],
    [pending('client-2', '2026-11-19T09:00:00Z')],
  );
  assert.deepEqual(plain(items.map((item) => item.kind).sort()), ['pending', 'uploaded']);
});

test('without IDs from the backend, matching falls back to the start time', () => {
  const items = combineHistoryItems(
    [uploaded('server-1', '2026-11-19T09:00:00Z')], // older backend: no client_trip_id field
    [pending('client-1', '2026-11-19T09:00:00+00:00')],
  );
  assert.deepEqual(plain(items.map((item) => item.kind)), ['uploaded']);
});

test('a lost reply is settled by marking the stored trip synced, without another upload', async (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const adapter = {
    execAsync: async (sql) => db.exec(sql),
    runAsync: async (sql, ...args) => db.prepare(sql).run(...args),
    getFirstAsync: async (sql, ...args) => db.prepare(sql).get(...args) ?? null,
    getAllAsync: async (sql, ...args) => db.prepare(sql).all(...args),
  };
  const storage = loadTs('../src/storage/local-trips.ts', (name) => {
    if (name === 'expo-crypto') return { randomUUID };
    if (name === 'expo-sqlite') return { openDatabaseAsync: async () => adapter };
    throw new Error(`Unexpected import ${name}`);
  });
  const trip = { start_time: '2026-11-19T09:00:00Z', end_time: '2026-11-19T09:00:30Z', readings: [], motion_readings: [] };
  const saved = await storage.saveLocalTrip('account-a', trip);
  // The backend saved it, but the app never got the reply
  const serverTrips = [uploaded('server-1', trip.start_time, saved.clientTripId)];

  const stillPending = await storage.listLocalTrips('account-a', 'pending');
  for (const match of findConfirmedPendingTrips(serverTrips, stillPending)) {
    await storage.markLocalTripSynced('account-a', match.clientTripId, match.serverTripId);
  }

  assert.equal((await storage.listLocalTrips('account-a', 'pending')).length, 0);
  const stored = await storage.getLocalTrip('account-a', saved.clientTripId);
  assert.equal(stored.status, 'synced');
  assert.equal(stored.serverTripId, 'server-1');
});

test('sync notices reach every listener until it stops listening', () => {
  let home = 0;
  let history = 0;
  const stopHome = onTripsSynced(() => { home += 1; });
  const stopHistory = onTripsSynced(() => { history += 1; });
  notifyTripsSynced();
  stopHome();
  notifyTripsSynced();
  stopHistory();
  notifyTripsSynced();
  assert.deepEqual([home, history], [1, 2]);
});
