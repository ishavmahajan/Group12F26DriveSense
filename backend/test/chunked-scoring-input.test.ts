import assert from "node:assert/strict";
import { test } from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createScoringRepository } from "../src/repositories/scoring-repository";
import { createTripRepository } from "../src/repositories/trip-repository";
import { validateScoringInput } from "../src/validation/scoring-validation";
import { validateTripPayload } from "../src/validation/trip-validation";

const tripId = "11111111-1111-4111-8111-111111111111";
const start = "2026-11-22T10:00:00.000Z";
const end = "2026-11-22T12:00:00.000Z";
const gps = { recorded_at: start, latitude: 43, longitude: -80, accuracy_m: 7 };
const motion = { recorded_at: start, accel_x: 0, accel_y: 0, accel_z: 1, unit: "g" };
const metadata = { requested_motion_hz: 10, motion_unit: "g", recording_mode: "mixed", motion_sensor_available_at_start: true, motion_gaps: [] };

test("scoring loads all 72k stored motion readings with quality metadata", async () => {
  const ranges: Array<[number, number]> = [];
  const client = {
    from(table: string) {
      const builder = {
        select(_columns: string, _options?: unknown) { return builder; },
        eq(_column: string, _value: string) { return builder; },
        not(_column: string, _operator: string, _value: null) { return builder; },
        order(_column: string, _options: unknown) { return builder; },
        maybeSingle: async () => ({ data: { trip_id: tripId, start_time: start, end_time: end, upload_metadata: metadata }, error: null }),
        range(from: number, to: number) {
          if (table === "motion_readings") ranges.push([from, to]);
          return { returns: async () => ({ data: table === "motion_readings" ? Array.from({ length: 1000 }, () => motion) : [gps], count: table === "motion_readings" ? 72000 : 1, error: null }) };
        },
      };
      return builder;
    },
  } as unknown as SupabaseClient;
  const result = await createScoringRepository(client).findInput("driver", tripId);
  assert.equal(result.error, null); assert.equal(result.data?.motion_readings.length, 72000);
  assert.equal(ranges.length, 72); assert.deepEqual(ranges.at(-1), [71000, 71999]);
  assert.equal(result.data?.readings[0].accuracy_m, 7); assert.deepEqual(result.data?.upload_metadata, metadata);
  assert.equal(validateScoringInput(result.data).ok, true);
  assert.equal(validateTripPayload(result.data).ok, false, "legacy HTTP cap remains unchanged");
});
test("scoring still rejects saved input above the 80k motion limit", () => {
  assert.equal(validateScoringInput({ trip_id: tripId, start_time: start, end_time: end, readings: [gps], motion_readings: Array.from({ length: 80001 }, () => motion) }).ok, false);
});

test("trip details load all GPS pages while score status reads omit them", async () => {
  const samples = Array.from({ length: 1200 }, (_, index) => ({ ...gps, longitude: -80 + index / 10000 }));
  const ranges: Array<[number, number]> = [];
  const client = { from() {
    const query = {
      select: () => query, eq: () => query, not: () => query, order: () => query,
      maybeSingle: async () => ({ data: { trip_id: tripId, start_time: start, end_time: end }, error: null }),
      range(from: number, to: number) {
        ranges.push([from, to]);
        return { returns: async () => ({ data: samples.slice(from, to + 1), count: samples.length, error: null }) };
      },
    };
    return query;
  } } as unknown as SupabaseClient;
  const repository = createTripRepository(client);
  assert.equal((await repository.findCompleted("driver", tripId, false)).data?.location_readings, undefined);
  assert.deepEqual(ranges, []);
  assert.deepEqual((await repository.findCompleted("driver", tripId)).data?.location_readings, samples);
  assert.deepEqual(ranges, [[0, 999], [1000, 1999]]);
});
