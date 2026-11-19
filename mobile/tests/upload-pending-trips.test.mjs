import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

// Run the production "Upload now" logic and local-trip SQL against SQLite.
// Only the Expo bridge and HTTP upload are replaced; no Supabase keys needed.
function loadTs(path, require = () => { throw new Error('Unexpected import'); }) {
  const source = readFileSync(new URL(path, import.meta.url), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const exports = {};
  vm.runInNewContext(code, { exports, require, console, Date, Map, JSON });
  return exports;
}
const { createPendingTripsUploader } = loadTs('../src/services/upload-pending-trips.ts');

const trip = (start) => ({
  start_time: start, end_time: start.replace(':00Z', ':30Z'),
  readings: [], motion_readings: [],
});

function fixture(t) {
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

  let readsUntilFailure = Infinity; // fail list reads after this many succeed
  let uploadDown = false;
  const uploads = [];
  const activity = { started: 0, ended: 0 };
  const deps = {
    listPending: async (accountId) => {
      if (readsUntilFailure <= 0) throw new Error('Database unavailable');
      readsUntilFailure -= 1;
      return storage.listLocalTrips(accountId, 'pending');
    },
    getTrip: storage.getLocalTrip,
    upload: async (_payload, clientTripId, accountId) => {
      uploads.push({ clientTripId, accountId });
      if (uploadDown) throw new Error('Network unavailable');
      return `server-${clientTripId}`;
    },
    markSynced: storage.markLocalTripSynced,
    beginActivity: () => { activity.started += 1; return () => { activity.ended += 1; }; },
    warn: () => {},
  };
  return {
    storage, deps, uploads, activity,
    failReadsAfter: (count) => { readsUntilFailure = count; },
    recoverReads: () => { readsUntilFailure = Infinity; },
    setUploadDown: (value) => { uploadDown = value; },
  };
}

test('a storage read failure is reported, uploads nothing and never says all uploaded', async (t) => {
  const f = fixture(t);
  await f.storage.saveLocalTrip('account-a', trip('2026-11-19T10:00:00Z'));
  const upload = createPendingTripsUploader(f.deps);
  f.failReadsAfter(0);

  const outcome = await upload('account-a', null);

  assert.equal(outcome.kind, 'read-failed');
  assert.equal(f.uploads.length, 0);
  assert.deepEqual(f.activity, { started: 1, ended: 1 });
});

test('a failed confirming read after uploading is read-failed, not all uploaded', async (t) => {
  const f = fixture(t);
  await f.storage.saveLocalTrip('account-a', trip('2026-11-19T10:00:00Z'));
  const upload = createPendingTripsUploader(f.deps);
  f.failReadsAfter(1); // the first read works, the confirming read fails

  const outcome = await upload('account-a', null);

  assert.equal(outcome.kind, 'read-failed');
  assert.equal(f.uploads.length, 1);
});

test('after storage recovers, trying again uploads pending trips and marks them synced', async (t) => {
  const f = fixture(t);
  const saved = await f.storage.saveLocalTrip('account-a', trip('2026-11-19T10:00:00Z'));
  const upload = createPendingTripsUploader(f.deps);
  f.failReadsAfter(0);
  assert.equal((await upload('account-a', null)).kind, 'read-failed');

  f.recoverReads();
  const outcome = await upload('account-a', null);

  assert.equal(outcome.kind, 'all-uploaded');
  assert.deepEqual(outcome.remaining, []);
  assert.deepEqual(f.uploads, [{ clientTripId: saved.clientTripId, accountId: 'account-a' }]);
  const stored = await f.storage.getLocalTrip('account-a', saved.clientTripId);
  assert.equal(stored.status, 'synced');
  assert.equal(stored.serverTripId, `server-${saved.clientTripId}`);
});

test('a failed upload keeps the trip pending and is reported as some failed', async (t) => {
  const f = fixture(t);
  await f.storage.saveLocalTrip('account-a', trip('2026-11-19T10:00:00Z'));
  const upload = createPendingTripsUploader(f.deps);
  f.setUploadDown(true);

  const outcome = await upload('account-a', null);

  assert.equal(outcome.kind, 'some-failed');
  assert.equal(outcome.remaining.length, 1);
  assert.equal((await f.storage.listLocalTrips('account-a', 'pending')).length, 1);
});

test("only this account's trips are uploaded, with their stored IDs, skipping the trip on screen", async (t) => {
  const f = fixture(t);
  const older = await f.storage.saveLocalTrip('account-a', trip('2026-11-19T09:00:00Z'));
  const onScreen = await f.storage.saveLocalTrip('account-a', trip('2026-11-19T10:00:00Z'));
  await f.storage.saveLocalTrip('account-b', trip('2026-11-19T09:00:00Z'));
  const upload = createPendingTripsUploader(f.deps);

  const outcome = await upload('account-a', onScreen.startTime);

  assert.equal(outcome.kind, 'all-uploaded');
  assert.deepEqual(f.uploads, [{ clientTripId: older.clientTripId, accountId: 'account-a' }]);
  assert.equal((await f.storage.listLocalTrips('account-b', 'pending')).length, 1);
  assert.equal((await f.storage.getLocalTrip('account-a', onScreen.clientTripId)).status, 'pending');
});

test('the lock and account activity are released even when something unexpected throws', async (t) => {
  const f = fixture(t);
  const upload = createPendingTripsUploader({ ...f.deps, listPending: async () => null });
  // null isn't a list: the run fails outside the per-trip error handling
  await assert.rejects(upload('account-a', null));
  assert.deepEqual(f.activity, { started: 1, ended: 1 });

  const working = createPendingTripsUploader(f.deps);
  assert.equal((await working('account-a', null)).kind, 'all-uploaded');
});

test('a second run while one is going does nothing', async (t) => {
  const f = fixture(t);
  await f.storage.saveLocalTrip('account-a', trip('2026-11-19T10:00:00Z'));
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const upload = createPendingTripsUploader({
    ...f.deps,
    upload: async (...args) => { await gate; return f.deps.upload(...args); },
  });

  const first = upload('account-a', null);
  assert.equal((await upload('account-a', null)).kind, 'busy');
  release();
  assert.equal((await first).kind, 'all-uploaded');
  assert.equal(f.uploads.length, 1);
  assert.deepEqual(f.activity, { started: 1, ended: 1 });
});
