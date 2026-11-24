import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import type { RequestHandler } from "express";
import { createApp } from "../src/app";
import type { TripRepository } from "../src/repositories/trip-repository";
import type { SaveTripInput } from "../src/types/trip";
import { validateTripPayload } from "../src/validation/trip-validation";

const TRIP_ID = "11111111-1111-4111-8111-111111111111";
const CLIENT_TRIP_ID = "22222222-2222-4222-8222-222222222222";
const trip = {
  start_time: "2026-11-14T10:00:00Z",
  end_time: "2026-11-14T10:01:00Z",
  readings: [{ recorded_at: "2026-11-14T10:00:30Z", latitude: 43, longitude: -80 }],
  motion_readings: [{
    recorded_at: "2026-11-14T10:00:30Z",
    accel_x: 0.1, accel_y: 0, accel_z: 1, unit: "g",
  }],
  client_trip_id: CLIENT_TRIP_ID,
};
const completed = { trip_id: TRIP_ID, ...trip, scoring_status: "pending" };
const saves: Array<{ driverId: string; trip: SaveTripInput }> = [];

// Authentication and database IO are replaced so the route contract can be
// checked without Supabase credentials or changes to a shared database.
const authenticate: RequestHandler = (req, res, next) => {
  const token = req.get("Authorization");
  if (token !== "Bearer driver-a" && token !== "Bearer driver-b") {
    res.status(401).json({ error: "A valid access token is required." });
    return;
  }
  res.locals.userId = token.slice("Bearer ".length);
  next();
};

const repository: TripRepository = {
  async listCompleted(driverId) {
    return { data: driverId === "driver-a" ? [completed] : [], error: null };
  },
  async findCompleted(driverId, tripId) {
    return {
      data: driverId === "driver-a" && tripId === TRIP_ID ? completed : null,
      error: null,
    };
  },
  async save(driverId, payload) {
    saves.push({ driverId, trip: payload });
    return { data: TRIP_ID, error: null };
  },
};

const app = createApp({ tripApiEnabled: true, tripRepository: repository, authenticate });
let server: ReturnType<typeof app.listen>;
let baseUrl: string;

before(async () => {
  await new Promise<void>((resolve) => {
    server = app.listen(0, "127.0.0.1", resolve);
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  });
});

test("health remains public", async () => {
  const response = await fetch(`${baseUrl}/health`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { message: "Backend is working!" });
});

test("all trip endpoints require authentication", async () => {
  for (const [method, path] of [["GET", "/trips"], ["GET", `/trips/${TRIP_ID}`], ["POST", "/trips"]]) {
    const response = await fetch(baseUrl + path, { method });
    assert.equal(response.status, 401);
  }
});

test("preflight permits the authorization header before authentication", async () => {
  const response = await fetch(`${baseUrl}/trips`, {
    method: "OPTIONS", headers: { Origin: "http://localhost:8081" },
  });
  assert.equal(response.status, 204);
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), "http://localhost:8081");
  assert.equal(response.headers.get("Access-Control-Allow-Headers"), "Content-Type, Authorization");
});

test("trip reads pass the authenticated driver to the repository", async () => {
  const own = await fetch(`${baseUrl}/trips/${TRIP_ID}`, {
    headers: { Authorization: "Bearer driver-a" },
  });
  assert.equal(own.status, 200);
  assert.deepEqual(await own.json(), { trip: completed });

  const other = await fetch(`${baseUrl}/trips/${TRIP_ID}`, {
    headers: { Authorization: "Bearer driver-b" },
  });
  assert.equal(other.status, 404);
  const list = await fetch(`${baseUrl}/trips`, {
    headers: { Authorization: "Bearer driver-b" },
  });
  assert.deepEqual(await list.json(), { trips: [] });
});

test("saving preserves the driver, retry ID, GPS readings and motion readings", async () => {
  const response = await fetch(`${baseUrl}/trips`, {
    method: "POST",
    headers: { Authorization: "Bearer driver-a", "Content-Type": "application/json" },
    body: JSON.stringify(trip),
  });
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), { message: "Trip saved successfully.", trip_id: TRIP_ID });
  assert.deepEqual(saves.at(-1), { driverId: "driver-a", trip });
});

test("legacy payloads default motion readings and client trip ID", () => {
  const result = validateTripPayload({ start_time: trip.start_time, end_time: trip.end_time, readings: [] });
  assert.ok(result.ok);
  assert.deepEqual(result.trip.motion_readings, []);
  assert.equal(result.trip.client_trip_id, null);
});

const invalidCases = [
  [null, "A trip object is required."],
  [{ ...trip, client_trip_id: "invalid" }, "Client trip ID must be a UUID."],
  [{ ...trip, start_time: null }, "Start and end times are required."],
  [{ ...trip, end_time: "2026-11-14T09:00:00Z" }, "Trip times are invalid."],
  [{ ...trip, readings: null }, "Readings must be an array with at most 10000 entries."],
  [{ ...trip, readings: [{ ...trip.readings[0], latitude: 95 }] }, "One or more GPS readings are invalid."],
  [{ ...trip, motion_readings: null }, "Motion readings must be an array with at most 10000 entries."],
  [{ ...trip, motion_readings: [{ ...trip.motion_readings[0], recorded_at: "2026-11-14T09:00:00Z" }] }, "One or more motion readings are invalid."],
] as const;

for (const [payload, message] of invalidCases) {
  test(`validation preserves: ${message}`, () => {
    assert.deepEqual(validateTripPayload(payload), { ok: false, error: message });
  });
}

test("invalid requests are rejected before database writes", async () => {
  const count = saves.length;
  const response = await fetch(`${baseUrl}/trips`, {
    method: "POST",
    headers: { Authorization: "Bearer driver-a", "Content-Type": "application/json" },
    body: JSON.stringify({ ...trip, client_trip_id: "invalid" }),
  });
  assert.equal(response.status, 400);
  assert.equal(saves.length, count);
});



test("legacy saves authenticate before parsing malformed or oversized bodies", async () => {
  for (const body of ["{private-payload", '"' + "x".repeat(2 * 1024 * 1024) + '"']) {
    const response = await fetch(baseUrl + "/trips", { method: "POST", headers: { "Content-Type": "application/json" }, body });
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { error: "A valid access token is required." });
  }
});

test("legacy parser failures return bounded JSON without echoing request data", async () => {
  const before = saves.length;
  for (const [body, status] of [["{private-payload", 400], ['"' + "x".repeat(2 * 1024 * 1024) + '"', 413]] as const) {
    const response = await fetch(baseUrl + "/trips", { method: "POST", headers: {
      Authorization: "Bearer driver-a", "Content-Type": "application/json" }, body });
    assert.equal(response.status, status);
    const result = await response.json();
    assert.equal(typeof result.error, "string");
    assert.equal(JSON.stringify(result).includes("private-payload"), false);
    assert.ok(JSON.stringify(result).length < 200);
  }
  assert.equal(saves.length, before);
});

test("unexpected repository read errors return safe JSON rather than an Express stack", async t => {
  const broken = createApp({ tripApiEnabled: true, authenticate, tripRepository: {
    ...repository, async listCompleted() { throw new Error("private-db-connection"); },
  } });
  const listener = broken.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => listener.once("listening", resolve));
  t.after(() => new Promise<void>(resolve => { listener.closeAllConnections(); listener.close(() => resolve()); }));
  const port = (listener.address() as AddressInfo).port;
  const response = await fetch(`http://127.0.0.1:${port}/trips`, { headers: { Authorization: "Bearer driver-a" } });
  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), { error: "Could not process the trip request." });
});
