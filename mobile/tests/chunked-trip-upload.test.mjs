import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
function load(file, imports = {}) {
  const exports = {};
  const code = ts.transpileModule(readFileSync(new URL(`../src/${file}.ts`, import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(code, { exports, require(name) { if (!(name in imports)) throw Error(`Unexpected import ${name}`); return imports[name]; }, Date, console, AbortController, setTimeout, clearTimeout, Headers, Response });
  return exports;
}
const errors = load('services/upload-errors');
const { createAuthenticatedRequest } = load('services/authenticated-request');
const plans = load('services/trip-upload-plan', { './upload-errors': errors });
const uploader = load('services/chunked-trip-upload', { './trip-upload-plan': plans, './upload-errors': errors });
const { createMotionCoverage } = load('services/motion-coverage');
const legacyCalls = [];
const { buildTripPayload, submitTrip } = load('services/trip-service', {
  './api-client': { authenticatedFetch: async (url, init, account) => { legacyCalls.push({ url, init, account }); return Response.json({ trip_id: randomUUID() }); } },
  './upload-errors': errors, '@/config/api': { API_BASE_URL: 'https://example.invalid' }, './chunked-trip-upload': uploader, './trip-upload-plan': plans,
});
const iso = ms => new Date(Date.UTC(2026, 10, 23, 12) + ms).toISOString();
function recording(n = 2500, duration = 60000) {
  return { upload_schema_version: 1, start_time: iso(0), end_time: iso(duration),
    readings: [{ recorded_at: iso(0), latitude: 43, longitude: -80, speed_mps: 10, accuracy_m: 5 }],
    motion_readings: Array.from({ length: n }, (_, i) => ({ recorded_at: iso(i * duration / Math.max(1, n)), accel_x: 0.1, accel_y: 0, accel_z: 1, unit: 'g' })),
    metadata: { requested_motion_hz: 10, motion_unit: 'g', recording_mode: 'foreground', motion_sensor_available_at_start: true, motion_gaps: [] } };
}
function server() {
  const id = randomUUID(), tripId = randomUUID(), chunks = new Map(), calls = [];
  let input, finalized = false, drop, errorStatus;
  async function request(url, init, account) {
    calls.push({ url, init, account }); assert.equal(account, 'A'); assert.ok(init.signal);
    if (errorStatus) return Response.json({ error: 'private internals' }, { status: errorStatus });
    const path = new URL(url).pathname; let result;
    if (path === '/trip-uploads') {
      if (input && input !== init.body) return Response.json({}, { status: 409 });
      input = init.body; result = { upload_id: id, status: finalized ? 'finalized' : 'uploading', trip_id: finalized ? tripId : null };
    } else if (path.endsWith('/finalize')) { finalized = true; result = { trip_id: tripId, upload_status: 'finalized', scoring_status: 'pending' }; }
    else if (path.includes('/chunks/')) {
      const sequence = Number(path.split('/').at(-1)); assert.ok(Buffer.byteLength(init.body) <= 256 * 1024);
      chunks.set(sequence, JSON.parse(init.body)); result = { upload_id: id, sequence, accepted: true };
    } else result = { upload_id: id, client_trip_id: JSON.parse(input).client_trip_id, status: finalized ? 'finalized' : 'uploading', trip_id: finalized ? tripId : null,
      received_sequences: [...chunks.keys()], received_gps_count: [...chunks.values()].reduce((n, c) => n + c.readings.length, 0), received_motion_count: [...chunks.values()].reduce((n, c) => n + c.motion_readings.length, 0) };
    if (drop && path.endsWith(drop)) { drop = null; throw Error('reply lost after commit'); }
    return Response.json(result);
  }
  return { request, chunks, calls, tripId, lose: path => { drop = path; }, fail: status => { errorStatus = status; } };
}
const sendFor = (s, timeout) => uploader.createChunkedTripUploader(s.request, 'https://example.invalid', timeout);

test('60- and 120-minute payloads preserve all 10Hz motion, accuracy and deterministic bounded chunks', () => {
  for (const minutes of [60, 120]) {
    const trip = recording(minutes * 600, minutes * 60000), original = structuredClone(trip), id = randomUUID();
    const payload = buildTripPayload({ startedAt: trip.start_time, endedAt: trip.end_time, readings: trip.readings, motionReadings: trip.motion_readings, metadata: trip.metadata });
    assert.equal(payload.motion_readings.length, minutes * 600);
    const plan = plans.planTripUpload(payload, id), chunks = plan.bodies.map(JSON.parse);
    assert.equal(chunks.reduce((n, c) => n + c.motion_readings.length, 0), minutes * 600);
    for (const body of plan.bodies) { const c = JSON.parse(body); assert.ok(c.readings.length <= 1000 && c.motion_readings.length <= 1000); assert.ok(Buffer.byteLength(body) <= plans.CHUNK_BYTES); }
    assert.equal(chunks[0].readings[0].accuracy_m, 5); assert.equal(plans.planTripUpload(payload, id).bodies.join(''), plan.bodies.join('')); assert.deepEqual(trip, original);
  }
});
test('a delayed stop keeps the two-hour recording and clips readings and motion gaps at the deadline', () => {
  const deadline = plans.MAX_TRIP_DURATION_MS;
  const trip = recording(1, deadline + 5000);
  const lateTime = iso(deadline + 1000);
  trip.readings.push({ ...trip.readings[0], recorded_at: iso(deadline) },
    { ...trip.readings[0], recorded_at: lateTime });
  trip.motion_readings.push({ ...trip.motion_readings[0], recorded_at: lateTime });
  trip.metadata.motion_gaps = [
    { start_time: iso(deadline - 5000), end_time: trip.end_time, reason: 'background_suspended' },
    { start_time: lateTime, end_time: trip.end_time, reason: 'unknown' },
  ];

  const payload = buildTripPayload({ startedAt: trip.start_time, endedAt: trip.end_time,
    readings: trip.readings, motionReadings: trip.motion_readings, metadata: trip.metadata });

  assert.equal(payload.end_time, iso(deadline));
  assert.equal(payload.readings.length, 2);
  assert.equal(payload.readings[1].recorded_at, iso(deadline));
  assert.equal(payload.motion_readings.length, 1);
  assert.equal(payload.metadata.motion_gaps.filter(gap => gap.reason === 'background_suspended').length, 1);
  assert.equal(payload.metadata.motion_gaps[0].end_time, iso(deadline));
  assert.equal(payload.metadata.motion_gaps.some(gap => gap.start_time >= iso(deadline)), false);
  assert.equal(trip.metadata.motion_gaps[0].end_time, trip.end_time);
  assert.doesNotThrow(() => plans.planTripUpload(payload, randomUUID()));
});
test('a lost chunk response resumes from server progress with a fresh uploader instance', async () => {
  const s = server(), trip = recording(), id = randomUUID(); s.lose('/chunks/0');
  await assert.rejects(sendFor(s)(trip, id, 'A')); assert.equal(s.chunks.size, 1);
  assert.equal(await sendFor(s)(trip, id, 'A'), s.tripId); assert.equal(s.calls.filter(c => c.url.endsWith('/chunks/0')).length, 1); assert.equal(s.chunks.size, 3);
});
test('lost create and finalization replies reuse the original identity and finalized trip', async () => {
  for (const drop of ['/trip-uploads', '/finalize']) {
    const s = server(), trip = recording(5), id = randomUUID(); s.lose(drop);
    await assert.rejects(sendFor(s)(trip, id, 'A')); assert.equal(await sendFor(s)(trip, id, 'A'), s.tripId);
    assert.equal(s.calls.filter(c => c.url.endsWith('/finalize')).length, 1);
  }
});
test('concurrent calls share one operation and changed content under the same ID is rejected', async () => {
  const s = server(), trip = recording(5), id = randomUUID(), send = sendFor(s), first = send(trip, id, 'A');
  assert.equal(first, send(structuredClone(trip), id, 'A'));
  const changed = structuredClone(trip); changed.motion_readings[0].accel_x = 3;
  await assert.rejects(send(changed, id, 'A'), e => e.kind === 'rejected'); assert.equal(await first, s.tripId); assert.equal(s.chunks.size, 1);
});
test('HTTP auth, conflicts, limits and provider errors keep safe retry classifications', async () => {
  for (const [status, kind] of [[401, 'sign-in-required'], [409, 'rejected'], [413, 'rejected'], [429, 'temporary'], [503, 'temporary']]) {
    const s = server(); s.fail(status);
    await assert.rejects(sendFor(s)(recording(1), randomUUID(), 'A'), e => e.kind === kind && !e.message.includes('private'));
  }
});
test('each chunk gets a fresh token and an account switch blocks the next request', async () => {
  const s = server(); let account = 'A', token = 0;
  const request = createAuthenticatedRequest({ async getSession() {
    return { data: { session: { access_token: `fresh-${++token}`, user: { id: account } } }, error: null };
  } }, async (url, init) => {
    assert.equal(new Headers(init.headers).get('Authorization'), `Bearer fresh-${token}`);
    const r = await s.request(url, init, 'A');
    if (url.endsWith('/chunks/0')) account = 'B';
    return r;
  });
  await assert.rejects(uploader.createChunkedTripUploader(request, 'https://example.invalid')(recording(), randomUUID(), 'A'), e => e.kind === 'other-account');
  assert.equal(s.chunks.size, 1); assert.equal(s.calls.some(c => c.url.endsWith('/finalize')), false);
  assert.equal(token, 4);
});
test('mismatched acknowledgements never finalize or confirm the trip', async () => {
  const s = server(), request = async (...args) => { const r = await s.request(...args); return args[0].endsWith('/chunks/0') ? Response.json({ upload_id: randomUUID(), sequence: 0, accepted: true }) : r; };
  await assert.rejects(uploader.createChunkedTripUploader(request, 'https://example.invalid')(recording(1), randomUUID(), 'A'));
  assert.equal(s.calls.some(c => c.url.endsWith('/finalize')), false);
});
test('inconsistent progress counts and duplicate or out-of-range sequences stop safely', async () => {
  for (const override of [{ received_sequences: [0, 0] }, { received_sequences: [199] }, { received_gps_count: 9 }]) {
    const s = server(), request = async (...args) => { const r = await s.request(...args); return args[1].method === 'GET' ? Response.json({ ...await r.json(), ...override }) : r; };
    await assert.rejects(uploader.createChunkedTripUploader(request, 'https://example.invalid')(recording(1), randomUUID(), 'A')); assert.equal(s.chunks.size, 0);
  }
});
test('timeout aborts and releases the operation so a later retry can resume', async () => {
  const s = server(); let first = true;
  const request = (...args) => { if (!first) return s.request(...args); first = false; return new Promise((_, reject) => args[1].signal.addEventListener('abort', () => reject(Error('aborted')), { once: true })); };
  const send = uploader.createChunkedTripUploader(request, 'https://example.invalid', 10), trip = recording(1), id = randomUUID();
  await assert.rejects(send(trip, id, 'A'), e => e.kind === 'temporary'); assert.equal(await send(trip, id, 'A'), s.tripId);
});
test('empty recordings finalize with zero chunks without invented readings', async () => {
  const s = server(), trip = recording(0); trip.readings = [];
  assert.equal(await sendFor(s)(trip, randomUUID(), 'A'), s.tripId); assert.equal(s.chunks.size, 0);
  assert.deepEqual(JSON.parse(s.calls.find(c => c.url.endsWith('/finalize')).init.body), { chunk_count: 0, gps_count: 0, motion_count: 0 });
});
test('exact duplicates are removed while bad dates and excess counts still fail before networking', async () => {
  const trip = recording(2), id = randomUUID(); trip.readings.push({ ...trip.readings[0] });
  assert.equal(JSON.parse(plans.planTripUpload(trip, id).createBody).expected_gps_count, 1);
  trip.readings[1].longitude = -81; const s = server(), send = sendFor(s);
  for (const changed of [{ ...recording(1), end_time: iso(7200001) }, { ...recording(1), metadata: undefined }, { ...recording(1), start_time: '2026-02-30T12:00:00Z' }, { ...recording(1), motion_readings: Array(80001).fill({}) }]) await assert.rejects(send(changed, id, 'A'), e => e.kind === 'rejected');
  assert.equal(s.calls.length, 0);
});
test('legacy pending trips keep POST /trips and unknown versions never fall back silently', async () => {
  legacyCalls.length = 0; const legacy = recording(1); delete legacy.upload_schema_version; delete legacy.metadata;
  await submitTrip(legacy, randomUUID(), 'A'); assert.equal(legacyCalls[0].url, 'https://example.invalid/trips');
  await assert.rejects(submitTrip({ ...legacy, upload_schema_version: 2 }, randomUUID(), 'A'), e => e.kind === 'rejected'); assert.equal(legacyCalls.length, 1);
});
test('motion metadata marks background pauses and unavailable sensors without claiming calibration', () => {
  let now = Date.parse(iso(0)); const tracker = createMotionCoverage(() => now);
  tracker.start(now, 'active'); tracker.available(true); now += 10000; tracker.appState('inactive'); now += 5000; tracker.appState('background'); now += 5000; tracker.appState('active'); now += 10000; tracker.stop();
  const data = tracker.snapshot(); assert.equal(data.recording_mode, 'mixed'); assert.equal(data.motion_gaps.length, 1); assert.equal(data.motion_gaps[0].reason, 'background_suspended'); assert.equal(Date.parse(data.motion_gaps[0].end_time) - Date.parse(data.motion_gaps[0].start_time), 10000);
  tracker.start(now, 'active'); now += 10000; tracker.stop(); assert.equal(tracker.snapshot().motion_sensor_available_at_start, false); assert.equal(tracker.snapshot().motion_gaps[0].reason, 'sensor_unavailable');
});
test('payload construction records sampling gaps without changing supplied metadata or thinning readings', () => {
  const trip = recording(2, 5000), original = structuredClone(trip.metadata), built = buildTripPayload({ startedAt: trip.start_time, endedAt: trip.end_time, readings: trip.readings, motionReadings: trip.motion_readings, metadata: trip.metadata });
  assert.ok(built.metadata.motion_gaps.length > 0); assert.equal(built.motion_readings.length, 2); assert.deepEqual(trip.metadata, original);
});


test('maximum-size numeric values still produce chunks within the UTF-8 byte limit', () => {
  const trip = recording(2500);
  trip.readings = Array.from({ length: 1000 }, (_, i) => ({ recorded_at: iso(i), latitude: 43.123456789012345,
    longitude: -80.123456789012345, speed_mps: Number.MAX_VALUE, accuracy_m: Number.MAX_VALUE }));
  for (const row of trip.motion_readings) { row.accel_x = Number.MAX_VALUE; row.accel_y = -Number.MAX_VALUE; row.accel_z = Number.MIN_VALUE; }
  const plan = plans.planTripUpload(trip, randomUUID());
  for (const body of plan.bodies) assert.ok(Buffer.byteLength(body, 'utf8') <= plans.CHUNK_BYTES);
  assert.equal(plan.bodies.map(JSON.parse).reduce((n, c) => n + c.motion_readings.length, 0), 2500);
});

test('GPS accuracy stays unknown when absent and GPS gaps are preserved rather than interpolated', () => {
  const trip = recording(1); delete trip.readings[0].accuracy_m;
  trip.readings.push({ ...trip.readings[0], recorded_at: iso(9000) });
  const plan = plans.planTripUpload(trip, randomUUID()), gps = JSON.parse(plan.bodies[0]).readings;
  assert.equal(gps.length, 2); assert.equal(gps[0].accuracy_m, null);
  assert.equal(Date.parse(gps[1].recorded_at) - Date.parse(gps[0].recorded_at), 9000);
});

test('a stalled session lookup times out even when its promise ignores AbortSignal', async () => {
  let finishSession;
  let calls = 0;
  const request = createAuthenticatedRequest({ getSession: () => new Promise(resolve => { finishSession = resolve; }) }, async () => { calls++; return Response.json({}); });
  const send = uploader.createChunkedTripUploader(request, 'https://example.invalid', 10);
  await assert.rejects(send(recording(1), randomUUID(), 'A'), error => error.code === 'upload_timeout' && error.uploadStage === 'create');
  finishSession({ data: { session: { access_token: 'late-token', user: { id: 'A' } } }, error: null });
  for (let i = 0; i < 10; i++) await Promise.resolve();
  assert.equal(calls, 0, 'late authentication must not start an aborted upload');
});

test('a stalled response body also times out and HTTP failure reports its upload stage', async () => {
  const send = uploader.createChunkedTripUploader(async () => ({ ok: true, text: () => new Promise(() => {}) }), 'https://example.invalid', 10);
  await assert.rejects(send(recording(1), randomUUID(), 'A'), error => error.code === 'upload_timeout');
  const s = server(); s.fail(400);
  await assert.rejects(sendFor(s)(recording(1), randomUUID(), 'A'), error => error.status === 400 && error.uploadStage === 'create');
});

test('conflicting motion groups recover as explicit coverage gaps without changing raw saved samples', async () => {
  const trip = recording(5, 1000), original = structuredClone(trip), id = randomUUID();
  trip.motion_readings.push({ ...trip.motion_readings[2], accel_x: 4 });
  const raw = structuredClone(trip), plan = plans.planTripUpload(trip, id), input = JSON.parse(plan.createBody);
  assert.equal(input.expected_motion_count, 4);
  assert.deepEqual(input.metadata.timing_conflicts, { gps_readings: 0, motion_readings: 2 });
  assert.deepEqual(input.metadata.motion_gaps, [{ start_time: iso(200), end_time: iso(600), reason: 'unknown' }]);
  const sent = plan.bodies.flatMap(body => JSON.parse(body).motion_readings);
  assert.equal(sent.some(row => row.recorded_at === iso(400)), false);
  assert.deepEqual(trip, raw); assert.equal(trip.motion_readings.length, original.motion_readings.length + 1);
  assert.match(plans.tripTimingWarning(trip), /2 motion readings.*excluded/);
  const s = server(); s.lose('/chunks/0'); await assert.rejects(sendFor(s)(trip, id, 'A'));
  assert.equal(await sendFor(s)(trip, id, 'A'), s.tripId);
  assert.equal(s.calls.filter(call => call.url.endsWith('/chunks/0')).length, 1);
});

test('conflicting GPS groups are omitted and both adjacent fixes lose usable accuracy', () => {
  const trip = recording(1, 1000);
  trip.readings = [0, 200, 400, 600, 800].map(time => ({ ...trip.readings[0], recorded_at: iso(time) }));
  trip.readings.push({ ...trip.readings[2], latitude: 44 });
  const raw = structuredClone(trip), plan = plans.planTripUpload(trip, randomUUID()), input = JSON.parse(plan.createBody);
  const sent = plan.bodies.flatMap(body => JSON.parse(body).readings);
  assert.equal(sent.length, 4); assert.equal(sent[1].accuracy_m, null); assert.equal(sent[2].accuracy_m, null);
  assert.equal(sent[0].accuracy_m, 5); assert.equal(sent[3].accuracy_m, 5);
  assert.deepEqual(input.metadata.timing_conflicts, { gps_readings: 2, motion_readings: 0 }); assert.deepEqual(trip, raw);
});

test('all ambiguous motion and many adjacent conflicts produce bounded unavailable coverage', () => {
  const trip = recording(0, 60000); trip.readings = [];
  trip.motion_readings = Array.from({ length: 2000 }, (_, i) => ({ recorded_at: iso(Math.floor(i / 2) * 10), accel_x: i % 2, accel_y: 0, accel_z: 1, unit: 'g' }));
  const plan = plans.planTripUpload(trip, randomUUID()), input = JSON.parse(plan.createBody);
  assert.equal(plan.bodies.length, 0); assert.equal(input.expected_motion_count, 0);
  assert.deepEqual(input.metadata.timing_conflicts, { gps_readings: 0, motion_readings: 2000 });
  assert.deepEqual(input.metadata.motion_gaps, [{ start_time: trip.start_time, end_time: trip.end_time, reason: 'unknown' }]);
});

test('valid recordings add no timing audit or quality warning and keep deterministic resume bodies', () => {
  const trip = recording(), id = randomUUID(), plan = plans.planTripUpload(trip, id);
  assert.equal(JSON.parse(plan.createBody).metadata.timing_conflicts, undefined); assert.equal(plan.qualityWarning, null);
  assert.equal(plans.tripTimingWarning(trip), null); assert.equal(plans.planTripUpload(structuredClone(trip), id).bodies.join(''), plan.bodies.join(''));
});
