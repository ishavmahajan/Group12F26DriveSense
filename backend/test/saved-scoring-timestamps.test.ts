import assert from "node:assert/strict";
import { test } from "node:test";
import { validateScoringInput } from "../src/validation/scoring-validation";
import { timestamp } from "../src/validation/trip-upload-validation";

const start = "2026-11-23T09:52:10.123456+00:00";
const end = "2026-11-23T09:53:10.123999+00:00";
const trip = () => ({ trip_id: "d82e559c-808c-4bbc-a249-2c49e1ffb7b6", start_time: start, end_time: end,
  readings: [{ recorded_at: start, latitude: 43, longitude: -80, accuracy_m: 5, speed_mps: 10 }],
  motion_readings: [{ recorded_at: end, accel_x: 0, accel_y: 0, accel_z: 1, unit: "g" }] });

test("saved timestamps normalize PostgreSQL precision and offsets without changing sensor data or input", () => {
  const input = trip();
  input.readings[0].recorded_at = "2026-11-23T04:52:10.123456-05:00";
  const original = structuredClone(input);
  const result = validateScoringInput(input, true);
  assert.ok(result.ok);
  assert.equal(result.trip.start_time, "2026-11-23T09:52:10.123Z");
  assert.equal(result.trip.end_time, "2026-11-23T09:53:10.123Z");
  assert.deepEqual(result.trip.readings[0], { ...input.readings[0], recorded_at: result.trip.start_time });
  assert.deepEqual(result.trip.motion_readings[0], { ...input.motion_readings[0], recorded_at: result.trip.end_time });
  assert.deepEqual(input, original);
  assert.equal(timestamp(start), null, "HTTP upload timestamp contract remains unchanged");
});

test("saved normalization rejects calendar rollovers, missing zones and excess precision", () => {
  for (const invalid of ["2026-02-30T09:52:10.123456Z", "2026-11-23T09:52:10.1234567Z", "2026-11-23T09:52:10.123"]) {
    const input = { ...trip(), start_time: invalid, readings: [], motion_readings: [] };
    assert.equal(validateScoringInput(input, true).ok, false, invalid);
  }
  for (const kind of ["readings", "motion_readings"] as const) {
    const input = trip();
    input[kind][0].recorded_at = "2026-11-23T09:52:10.1234567Z";
    assert.equal(validateScoringInput(input, true).ok, false);
  }
});
