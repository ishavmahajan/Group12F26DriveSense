import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { before, after, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { RequestHandler } from "express";
import { createApp } from "../src/app";
import { createTripUploadRepository } from "../src/repositories/trip-upload-repository";
import type { TripRepository } from "../src/repositories/trip-repository";
import { createChunkedTripUploader } from "../../mobile/src/services/chunked-trip-upload";
import { timestamp, validateCreateUpload, validateChunk, chunkSequence } from "../src/validation/trip-upload-validation";

const driver = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const db = new PGlite();
const start = "2026-11-22T10:00:00.000Z";
const at = (milliseconds: number) => new Date(Date.parse(start) + milliseconds).toISOString();
const metadata = { requested_motion_hz: 10, motion_unit: "g", recording_mode: "foreground", motion_sensor_available_at_start: true, motion_gaps: [] };
const session = (gps = 1, motion = 1, duration = 60_000) => ({ client_trip_id: randomUUID(), start_time: start, end_time: at(duration), schema_version: 1, expected_gps_count: gps, expected_motion_count: motion, metadata });
const chunk = (time = 0) => ({ readings: [{ recorded_at: at(time), latitude: 43, longitude: -80, speed_mps: 12, accuracy_m: 8 }], motion_readings: [{ recorded_at: at(time), accel_x: 0, accel_y: 0, accel_z: 1, unit: "g" }] });
const manifest = { chunk_count: 1, gps_count: 1, motion_count: 1 };

// Execute the repository's named RPCs against real PostgreSQL functions in PGlite.
// This exercises migrations/transactions, but not independent PostgreSQL sessions.
const client = {
  async rpc(name: string, args: Record<string, unknown>) {
    const signatures: Record<string, string[]> = {
      create_trip_upload: ["p_driver_id", "p_input"], get_trip_upload: ["p_driver_id", "p_upload_id"],
      put_trip_upload_chunk: ["p_driver_id", "p_upload_id", "p_sequence", "p_chunk"],
      finalize_trip_upload: ["p_driver_id", "p_upload_id", "p_manifest"],
    };
    const keys = signatures[name];
    if (!keys) throw new Error("Unexpected RPC");
    try {
      const result = await db.query<{ result: unknown }>(`SELECT public.${name}(${keys.map((_, i) => "$" + (i + 1)).join(",")}) AS result`, keys.map(key => typeof args[key] === "object" ? JSON.stringify(args[key]) : args[key]));
      return { data: result.rows[0].result, error: null };
    } catch (error) { return { data: null, error: { message: String(error) } }; }
  },
} as unknown as SupabaseClient;

const tripRepository: TripRepository = {
  async listCompleted() { return { data: [], error: null }; },
  async findCompleted() { return { data: null, error: null }; },
  async save() { return { data: null, error: { code: "PT409", message: "internal" } }; },
};
const authenticate: RequestHandler = (req, res, next) => {
  const token = req.get("Authorization");
  if (token !== `Bearer ${driver}` && token !== `Bearer ${other}`) { res.sendStatus(401); return; }
  res.locals.userId = token.slice(7); next();
};
const app = createApp({ tripApiEnabled: true, tripRepository, authenticate, tripUploadRepository: createTripUploadRepository(client) });
let server: ReturnType<typeof app.listen>;
let url: string;
before(async () => {
  await db.exec("CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS; CREATE SCHEMA auth; CREATE TABLE auth.users(id UUID PRIMARY KEY);");
  const directory = new URL("../sql/", import.meta.url);
  for (const file of readdirSync(directory).filter(file => file.endsWith(".sql")).sort()) await db.exec(readFileSync(new URL(file, directory), "utf8"));
  await db.exec(`INSERT INTO auth.users VALUES ('${driver}'), ('${other}'); INSERT INTO public.drivers VALUES ('${driver}', 'A'), ('${other}', 'B');`);
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", resolve); });
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => { if (server) await new Promise<void>(resolve => server.close(() => resolve())); await db.close(); });
async function request(path: string, method = "GET", body?: unknown, owner = driver) {
  return fetch(url + path, { method, headers: { Authorization: `Bearer ${owner}`, "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
}
async function create(input = session()) {
  const response = await request("/trip-uploads", "POST", input);
  assert.equal(response.status, 201);
  return (await response.json() as { upload_id: string }).upload_id;
}
async function count(table: "trips" | "location_readings" | "motion_readings") {
  return (await db.query<{ n: number }>(`SELECT count(*)::INTEGER AS n FROM public.${table}`)).rows[0].n;
}

test("all upload operations authenticate before parsing input", async () => {
  const id = randomUUID();
  for (const [path, method] of [["/trip-uploads", "POST"], [`/trip-uploads/${id}`, "GET"], [`/trip-uploads/${id}/chunks/0`, "PUT"], [`/trip-uploads/${id}/finalize`, "POST"]]) {
    const response = await fetch(url + path, { method, headers: { "Content-Type": "application/json" }, body: method === "GET" ? undefined : "{" });
    assert.equal(response.status, 401);
  }
});
test("upload preflight permits PUT and authorization", async () => {
  const response = await fetch(url + "/trip-uploads", { method: "OPTIONS", headers: { Origin: "http://localhost:8081" } });
  assert.equal(response.status, 204); assert.match(response.headers.get("Access-Control-Allow-Methods")!, /PUT/);
});
test("create is idempotent, canonical, account-scoped and ignores caller driver IDs", async () => {
  const input = session(); const id = await create({ ...input, driver_id: other } as typeof input);
  const retry = await request("/trip-uploads", "POST", { ...input, start_time: "2026-11-22T10:00:00Z" });
  assert.equal(retry.status, 200); assert.equal((await retry.json() as { upload_id: string }).upload_id, id);
  assert.equal((await request("/trip-uploads", "POST", { ...input, expected_motion_count: 2 })).status, 409);
  assert.equal((await request(`/trip-uploads/${id}`, "GET", undefined, other)).status, 404);
  assert.equal((await request("/trip-uploads", "POST", input, other)).status, 201);
});
test("chunks resume, retry by validated content, and finalize once", async () => {
  const input = session(); const id = await create(input); const beforeTrips = await count("trips");
  assert.equal((await request(`/trip-uploads/${id}/chunks/0`, "PUT", chunk())).status, 201);
  assert.equal(await count("trips"), beforeTrips, "staging is invisible to trip/scoring queries");
  const retry = chunk(); retry.readings[0].recorded_at = "2026-11-22T10:00:00Z";
  assert.equal((await request(`/trip-uploads/${id}/chunks/0`, "PUT", retry)).status, 200);
  assert.equal((await request(`/trip-uploads/${id}/chunks/0`, "PUT", chunk(100))).status, 409);
  const progress = await (await request(`/trip-uploads/${id}`)).json() as Record<string, unknown>;
  assert.deepEqual(progress.received_sequences, [0]); assert.equal(progress.received_motion_count, 1);
  const results = await Promise.all([request(`/trip-uploads/${id}/finalize`, "POST", manifest), request(`/trip-uploads/${id}/finalize`, "POST", manifest)]);
  assert.deepEqual(results.map(r => r.status), [200, 200]);
  const bodies = await Promise.all(results.map(r => r.json())) as Array<{ trip_id: string; scoring_status: string }>;
  assert.equal(bodies[0].trip_id, bodies[1].trip_id); assert.equal(bodies[0].scoring_status, "pending");
  assert.equal(await count("trips"), beforeTrips + 1);
  const saved = await db.query<{ accuracy_m: number }>("SELECT accuracy_m FROM public.location_readings WHERE trip_id=$1", [bodies[0].trip_id]);
  assert.equal(saved.rows[0].accuracy_m, 8);
  assert.equal((await request(`/trip-uploads/${id}/chunks/0`, "PUT", chunk())).status, 200);
  assert.equal((await request(`/trip-uploads/${id}/chunks/1`, "PUT", chunk(1))).status, 409);
  assert.equal((await request(`/trip-uploads/${id}/finalize`, "POST", { ...manifest, chunk_count: 2 })).status, 409);
  await db.query("UPDATE public.trips SET scoring_status='processing' WHERE trip_id=$1", [bodies[0].trip_id]);
  assert.equal((await (await request(`/trip-uploads/${id}/finalize`, "POST", manifest)).json() as { scoring_status: string }).scoring_status, "processing");
  assert.equal((await request("/trip-uploads", "POST", input)).status, 200);
});
test("another account cannot write or finalize an upload", async () => {
  const id = await create();
  assert.equal((await request(`/trip-uploads/${id}/chunks/0`, "PUT", chunk(), other)).status, 404);
  assert.equal((await request(`/trip-uploads/${id}/finalize`, "POST", manifest, other)).status, 404);
});
test("missing chunks, count mismatch and cross-chunk ordering cannot finalize", async () => {
  const id = await create(session(2, 2));
  assert.equal((await request(`/trip-uploads/${id}/chunks/1`, "PUT", chunk(10))).status, 201);
  assert.equal((await request(`/trip-uploads/${id}/finalize`, "POST", { chunk_count: 2, gps_count: 2, motion_count: 2 })).status, 409);
  assert.equal((await request(`/trip-uploads/${id}/chunks/0`, "PUT", chunk(20))).status, 201);
  const beforeTrips = await count("trips");
  assert.equal((await request(`/trip-uploads/${id}/finalize`, "POST", { chunk_count: 2, gps_count: 2, motion_count: 2 })).status, 400);
  assert.equal(await count("trips"), beforeTrips);
});
test("out-of-order arrivals finalize when sensor time order is correct", async () => {
  const id = await create(session(2, 2));
  await request(`/trip-uploads/${id}/chunks/1`, "PUT", chunk(20));
  await request(`/trip-uploads/${id}/chunks/0`, "PUT", chunk(10));
  assert.equal((await request(`/trip-uploads/${id}/finalize`, "POST", { chunk_count: 2, gps_count: 2, motion_count: 2 })).status, 200);
});
test("out-of-window data, over-count chunks and invalid IDs/sequences are rejected", async () => {
  const id = await create();
  assert.equal((await request(`/trip-uploads/${id}/chunks/0`, "PUT", chunk(-100))).status, 400);
  await request(`/trip-uploads/${id}/chunks/0`, "PUT", chunk());
  assert.equal((await request(`/trip-uploads/${id}/chunks/1`, "PUT", chunk(100))).status, 409);
  for (const sequence of ["-1", "200", "01", "1.5"]) assert.equal((await request(`/trip-uploads/${id}/chunks/${sequence}`, "PUT", chunk())).status, 400);
  assert.equal((await request("/trip-uploads/not-a-uuid")).status, 400);
});
test("malformed and oversized input return safe JSON errors", async () => {
  const malformed = await fetch(url + "/trip-uploads", { method: "POST", headers: { Authorization: `Bearer ${driver}`, "Content-Type": "application/json" }, body: "{" });
  assert.equal(malformed.status, 400);
  const huge = await request("/trip-uploads", "POST", { padding: "x".repeat(256 * 1024) });
  assert.equal(huge.status, 413); assert.equal((await huge.json() as { code: string }).code, "payload_too_large");
});
test("validation handles limits, units, accuracy, metadata and calendar dates", () => {
  assert.ok(validateCreateUpload(session(10_000, 80_000, 7_200_000)).ok);
  for (const input of [session(10_001, 1), session(1, 80_001), session(1, 1, 7_200_001), { ...session(), metadata: { ...metadata, recording_mode: ["foreground"] } }, { ...session(), metadata: { ...metadata, motion_gaps: [{ start_time: at(-1), end_time: at(1), reason: "unknown" }] } }]) assert.equal(validateCreateUpload(input).ok, false);
  const badAccuracy = chunk(); badAccuracy.readings[0].accuracy_m = -1; assert.equal(validateChunk(badAccuracy).ok, false);
  const badUnit = chunk(); badUnit.motion_readings[0].unit = "m/s2"; assert.equal(validateChunk(badUnit).ok, false);
  assert.equal(validateChunk({ readings: [], motion_readings: Array.from({ length: 1001 }, () => chunk().motion_readings[0]) }).ok, false);
  assert.equal(timestamp("2026-02-30T10:00:00Z"), null); assert.equal(timestamp("2026-11-22T24:00:00Z"), null);
  assert.equal(timestamp("2026-11-22T10:00:00"), null); assert.equal(chunkSequence("199"), 199);
});
test("legacy/chunked identity conflicts serialize through the same database contract", async () => {
  const input = session(); await create(input);
  await assert.rejects(db.query("SELECT public.save_trip_idempotent($1,$2,$3,$4,'[]','[]')", [driver, input.client_trip_id, start, at(60_000)]), (e: unknown) => (e as { code: string }).code === "PT409");
  const legacy = session();
  await db.query("SELECT public.save_trip_idempotent($1,$2,$3,$4,'[]','[]')", [driver, legacy.client_trip_id, start, at(60_000)]);
  assert.equal((await request("/trip-uploads", "POST", legacy)).status, 409);
  const response = await request("/trips", "POST", { ...input, readings: [], motion_readings: [] });
  assert.equal(response.status, 409);
});
test("staging access and RPC execution are restricted to the backend role", async () => {
  const result = await db.query<{ allowed: boolean }>("SELECT has_function_privilege('authenticated', 'public.finalize_trip_upload(uuid,uuid,jsonb)', 'EXECUTE') AS allowed");
  assert.equal(result.rows[0].allowed, false);
  const role = await db.query<{ allowed: boolean }>("SELECT has_function_privilege('service_role', 'public.finalize_trip_upload(uuid,uuid,jsonb)', 'EXECUTE') AS allowed");
  assert.equal(role.rows[0].allowed, true);
});
test("database failure during finalization rolls back the trip and exposes a safe error", async () => {
  const id = await create(); await request(`/trip-uploads/${id}/chunks/0`, "PUT", chunk());
  // Simulate damaged staging: the location CHECK fails after the trip INSERT.
  await db.query("UPDATE public.trip_upload_chunks SET payload=jsonb_set(payload,'{readings,0,latitude}','95') WHERE upload_id=$1", [id]);
  const beforeTrips = await count("trips");
  const response = await request(`/trip-uploads/${id}/finalize`, "POST", manifest);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: "Could not process trip upload.", code: "uploads_unavailable" });
  assert.equal(await count("trips"), beforeTrips);
  assert.equal((await (await request(`/trip-uploads/${id}`)).json() as { status: string }).status, "uploading");
});
test("service role can finalize while authenticated role cannot access staging", async () => {
  const input = session(0, 0);
  await db.exec("SET ROLE service_role");
  try {
    const repository = createTripUploadRepository(client);
    const created = await repository.create(driver, input as Parameters<typeof repository.create>[1]);
    assert.equal(created.error, null);
    const finalized = await repository.finalize(driver, created.data!.upload_id!, { chunk_count: 0, gps_count: 0, motion_count: 0 });
    assert.equal(finalized.error, null); assert.equal(finalized.data?.scoring_status, "pending");
  } finally { await db.exec("RESET ROLE"); }
  await db.exec("SET ROLE authenticated");
  try { await assert.rejects(db.query("SELECT * FROM public.trip_uploads")); }
  finally { await db.exec("RESET ROLE"); }
});
for (const minutes of [60, 120]) {
  test(`${minutes}-minute mobile uploader preserves every reading across interrupted HTTP and SQL finalization`, async () => {
    const motionCount = minutes * 60 * 10, gpsCount = minutes * 60;
    const clientId = randomUUID();
    const recording = {
      upload_schema_version: 1 as const, start_time: start, end_time: at(minutes * 60_000),
      readings: Array.from({ length: gpsCount }, (_, i) => ({ recorded_at: at(i * 1000), latitude: 43, longitude: -80, speed_mps: 12, accuracy_m: 5 })),
      motion_readings: Array.from({ length: motionCount }, (_, i) => ({ recorded_at: at(i * 100), accel_x: 0.1, accel_y: 0, accel_z: 1, unit: "g" as const })),
      metadata: { ...metadata, motion_unit: "g" as const, recording_mode: "foreground" as const },
    };
    let loseChunk = true, loseFinal = minutes === 120, firstChunkCalls = 0;
    const transport = async (target: string, init: RequestInit, account: string) => {
      assert.equal(account, driver);
      if (typeof init.body === "string") assert.ok(Buffer.byteLength(init.body) < 256 * 1024);
      const headers = new Headers(init.headers); headers.set("Authorization", `Bearer ${account}`);
      const response = await fetch(target, { ...init, headers });
      if (target.endsWith("/chunks/0")) {
        firstChunkCalls++;
        if (loseChunk) { loseChunk = false; assert.equal(response.status, 201); throw new Error("Lost committed chunk reply"); }
      }
      if (target.endsWith("/finalize") && loseFinal) { loseFinal = false; assert.equal(response.status, 200); throw new Error("Lost committed finalization reply"); }
      return response;
    };
    await assert.rejects(createChunkedTripUploader(transport, url)(recording, clientId, driver));
    assert.equal((await db.query<{n:number}>("SELECT count(*)::int n FROM public.trips WHERE client_trip_id=$1", [clientId])).rows[0].n, 0);
    let tripId: string;
    if (minutes === 120) {
      await assert.rejects(createChunkedTripUploader(transport, url)(recording, clientId, driver));
      tripId = await createChunkedTripUploader(transport, url)(recording, clientId, driver);
    } else tripId = await createChunkedTripUploader(transport, url)(recording, clientId, driver);
    assert.equal(firstChunkCalls, 1, "fresh uploader skips the already committed chunk");
    assert.equal(await createChunkedTripUploader(transport, url)(recording, clientId, driver), tripId);
    assert.equal((await db.query<{n:number}>("SELECT count(*)::int n FROM public.motion_readings WHERE trip_id=$1", [tripId])).rows[0].n, motionCount);
    assert.equal((await db.query<{n:number}>("SELECT count(*)::int n FROM public.location_readings WHERE trip_id=$1 AND accuracy_m=5", [tripId])).rows[0].n, gpsCount);
    assert.deepEqual((await db.query<{upload_metadata:unknown}>("SELECT upload_metadata FROM public.trips WHERE trip_id=$1", [tripId])).rows[0].upload_metadata, metadata);
    assert.equal((await db.query<{n:number}>("SELECT count(*)::int n FROM public.scoring_jobs WHERE trip_id=$1", [tripId])).rows[0].n, 1);
  });
}

test('mobile timing-conflict recovery persists audit counts, gaps and safe GPS coverage', async () => {
  const clientId = randomUUID();
  const recording = { upload_schema_version: 1 as const, start_time: start, end_time: at(1000),
    metadata: { ...metadata, motion_unit: "g" as const, recording_mode: "foreground" as const },
    readings: [0, 200, 400, 600, 800].map(time => ({ recorded_at: at(time), latitude: 43, longitude: -80, speed_mps: 12, accuracy_m: 5 })),
    motion_readings: [0, 200, 400, 600, 800].map(time => ({ recorded_at: at(time), accel_x: 0, accel_y: 0, accel_z: 1, unit: "g" as const })),
  };
  recording.readings.push({ ...recording.readings[2], latitude: 44 });
  recording.motion_readings.push({ ...recording.motion_readings[2], accel_x: 4 });
  const original = structuredClone(recording);
  const transport = (target: string, init: RequestInit, account: string) => {
    const headers = new Headers(init.headers); headers.set("Authorization", `Bearer ${account}`);
    return fetch(target, { ...init, headers });
  };
  const id = await createChunkedTripUploader(transport, url)(recording, clientId, driver);
  const saved = (await db.query<any>("SELECT upload_metadata FROM public.trips WHERE trip_id=$1", [id])).rows[0].upload_metadata;
  assert.deepEqual(saved.timing_conflicts, { gps_readings: 2, motion_readings: 2 });
  assert.deepEqual(saved.motion_gaps, [{ start_time: at(200), end_time: at(600), reason: "unknown" }]);
  const gps = (await db.query<any>("SELECT * FROM public.location_readings WHERE trip_id=$1 ORDER BY recorded_at", [id])).rows;
  assert.equal(gps.length, 4); assert.equal(gps[1].accuracy_m, null); assert.equal(gps[2].accuracy_m, null);
  assert.equal((await db.query<{n:number}>("SELECT count(*)::int n FROM public.motion_readings WHERE trip_id=$1", [id])).rows[0].n, 4);
  assert.deepEqual(recording, original);
});

test('timing audit metadata rejects invalid counts and preserves the legacy canonical shape when absent', () => {
  const normal = session();
  assert.equal(validateCreateUpload(normal).ok, true);
  for (const timing_conflicts of [null, { gps_readings: -1, motion_readings: 2 }, { gps_readings: 0, motion_readings: 80001 }, { gps_readings: 0, motion_readings: 0 }]) {
    assert.equal(validateCreateUpload({ ...normal, metadata: { ...normal.metadata, timing_conflicts } }).ok, false);
  }
  const good = validateCreateUpload({ ...normal, metadata: { ...normal.metadata, timing_conflicts: { gps_readings: 0, motion_readings: 2 } } });
  assert.ok(good.ok); assert.deepEqual(good.value.metadata.timing_conflicts, { gps_readings: 0, motion_readings: 2 });
});
