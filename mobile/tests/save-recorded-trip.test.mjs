import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

// Run the production save coordinator and SQL against SQLite. Only the Expo
// bridge and HTTP transport are replaced; no Supabase project or keys needed.
function loadTs(path, require = () => { throw new Error('Unexpected import'); }) {
  const source = readFileSync(new URL(path, import.meta.url), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const exports = {};
  vm.runInNewContext(code, { exports, require, console, Date, Map, JSON });
  return exports;
}
const { createRecordedTripSaver } = loadTs('../src/services/save-recorded-trip.ts');
const payload = {
  start_time: '2026-11-16T15:00:00Z', end_time: '2026-11-16T15:01:00Z',
  readings: [], motion_readings: [],
};

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  let storageDown = false;
  let loseResponse = false;
  const uploads = [];
  const server = new Map();
  const warnings = [];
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
  const deps = {
    newId: randomUUID,
    saveLocal: async (...args) => {
      if (storageDown) throw new Error('Disk unavailable');
      return storage.saveLocalTrip(...args);
    },
    upload: async (_trip, id, account) => {
      uploads.push({ id, account });
      const key = JSON.stringify([account, id]);
      if (!server.has(key)) server.set(key, randomUUID());
      if (loseResponse) { loseResponse = false; throw new Error('Response lost'); }
      return server.get(key);
    },
    markSynced: storage.markLocalTripSynced,
    warn: (...args) => warnings.push(args),
  };
  return { storage, deps, server, uploads, warnings,
    setStorageDown: (value) => { storageDown = value; },
    loseNextResponse: () => { loseResponse = true; } };
}

test('storage recovery after a lost response keeps one local and server trip', async (t) => {
  const f = fixture(t);
  const save = createRecordedTripSaver(f.deps);
  f.setStorageDown(true); f.loseNextResponse();
  await assert.rejects(save('account-a', payload), /Response lost/);
  const firstId = f.uploads[0].id;
  f.setStorageDown(false);
  const result = await save('account-a', payload);
  assert.equal(f.uploads[1].id, firstId);
  assert.equal(f.server.size, 1);
  const rows = await f.storage.listLocalTrips('account-a');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].clientTripId, firstId);
  assert.equal(rows[0].serverTripId, result);
  assert.equal(rows[0].status, 'synced');
});

test('a later pending uploader reuses the persisted ID after another lost response', async (t) => {
  const f = fixture(t);
  const save = createRecordedTripSaver(f.deps);
  f.setStorageDown(true); f.loseNextResponse();
  await assert.rejects(save('account-a', payload));
  f.setStorageDown(false); f.loseNextResponse();
  await assert.rejects(save('account-a', payload));
  const pending = await f.storage.listLocalTrips('account-a', 'pending');
  assert.equal(pending.length, 1);
  assert.equal(pending[0].clientTripId, f.uploads[0].id);
  // Simulate a new hook/session with no in-memory retry map.
  await createRecordedTripSaver(f.deps)('account-a', payload);
  assert.equal(f.server.size, 1);
  assert.equal(f.uploads[2].id, f.uploads[0].id);
});

test('existing pending recordings keep their original database ID', async (t) => {
  const f = fixture(t);
  const old = await f.storage.saveLocalTrip('account-a', payload);
  await createRecordedTripSaver(f.deps)('account-a', payload);
  assert.equal(f.uploads[0].id, old.clientTripId);
});

test('the same start time under two accounts has separate identities and local rows', async (t) => {
  const f = fixture(t);
  const save = createRecordedTripSaver(f.deps);
  await save('account-a', payload); await save('account-b', payload);
  assert.notEqual(f.uploads[0].id, f.uploads[1].id);
  assert.equal(f.server.size, 2);
  const a = await f.storage.listLocalTrips('account-a');
  const b = await f.storage.listLocalTrips('account-b');
  assert.equal(a.length, 1); assert.equal(b.length, 1);
  assert.equal(await f.storage.getLocalTrip('account-b', a[0].clientTripId), null);
});

test('repeated storage failures keep the first attempted upload ID', async (t) => {
  const f = fixture(t);
  const save = createRecordedTripSaver(f.deps);
  f.setStorageDown(true);
  for (let attempt = 0; attempt < 3; attempt++) {
    f.loseNextResponse(); await assert.rejects(save('account-a', payload));
  }
  assert.equal(new Set(f.uploads.map(({ id }) => id)).size, 1);
  assert.equal(f.server.size, 1);
});

test('failure to mark synced does not turn a confirmed upload into a failure', async (t) => {
  const f = fixture(t);
  const save = createRecordedTripSaver({ ...f.deps, markSynced: async () => { throw new Error('Disk full'); } });
  const id = await save('account-a', payload);
  assert.ok(id);
  assert.equal((await f.storage.listLocalTrips('account-a', 'pending')).length, 1);
  await createRecordedTripSaver(f.deps)('account-a', payload);
  assert.equal(f.server.size, 1);
  assert.equal(f.warnings.length, 1);
});

test('an unexpected stored identity change prevents another upload', async (t) => {
  const f = fixture(t);
  let corrupt = false;
  const save = createRecordedTripSaver({ ...f.deps, saveLocal: async (...args) => {
    const local = await f.deps.saveLocal(...args);
    return corrupt ? { ...local, clientTripId: randomUUID() } : local;
  } });
  f.loseNextResponse(); await assert.rejects(save('account-a', payload));
  corrupt = true;
  await assert.rejects(save('account-a', payload), /stored trip ID changed/);
  assert.equal(f.uploads.length, 1);
});


test('a full 120-minute chunk recording survives SQLite and a fresh saver without changing upload contents', async t => {
  const f = fixture(t), full = { ...payload, upload_schema_version: 1,
    end_time: '2026-11-16T17:00:00.000Z', metadata: { requested_motion_hz: 10, motion_unit: 'g', recording_mode: 'mixed', motion_sensor_available_at_start: true, motion_gaps: [] },
    readings: [{ recorded_at: payload.start_time, latitude: 43, longitude: -80, speed_mps: 10, accuracy_m: 7 }],
    motion_readings: Array.from({ length: 72000 }, (_, i) => ({ recorded_at: new Date(Date.parse(payload.start_time) + i * 100).toISOString(), accel_x: 0.1, accel_y: 0, accel_z: 1, unit: 'g' })) };
  let attemptedPayload;
  const deps = { ...f.deps, upload: async (trip, ...rest) => { attemptedPayload = trip; return f.deps.upload(trip, ...rest); } };
  f.loseNextResponse(); await assert.rejects(createRecordedTripSaver(deps)('account-a', full));
  const pending = await f.storage.listLocalTrips('account-a', 'pending'); assert.equal(pending.length, 1);
  const restored = await f.storage.getLocalTrip('account-a', pending[0].clientTripId);
  assert.equal(restored.payload.motion_readings.length, 72000); assert.equal(restored.payload.readings[0].accuracy_m, 7);
  const changed = { ...full, motion_readings: [], metadata: { ...full.metadata, recording_mode: 'foreground' } };
  await createRecordedTripSaver(deps)('account-a', changed);
  assert.equal(attemptedPayload.motion_readings.length, 72000); assert.equal(attemptedPayload.metadata.recording_mode, 'mixed');
  assert.equal(f.uploads[0].id, f.uploads[1].id); assert.equal(f.server.size, 1);
});

test('new chunk uploads do not reserve a remote session when local persistence fails', async t => {
  const f = fixture(t); f.setStorageDown(true);
  await assert.rejects(createRecordedTripSaver(f.deps)('account-a', { ...payload, upload_schema_version: 1 }));
  assert.equal(f.uploads.length, 0); assert.equal(f.server.size, 0);
});
