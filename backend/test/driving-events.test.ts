import assert from "node:assert/strict";
import { test } from "node:test";
import { detectDrivingEvents, type ForwardAcceleration } from "../src/scoring/driving-event-detector";
import type { GpsReading } from "../src/types/trip";

const iso = (seconds: number) => new Date(Date.UTC(2026, 10, 22) + seconds * 1000).toISOString();
function motion(value: (seconds: number) => number, duration = 10): ForwardAcceleration[] {
  return Array.from({ length: duration * 10 + 1 }, (_, index) => ({
    recorded_at: iso(index / 10), forward_mps2: value(index / 10),
    gravity_removed: true, direction_verified: true,
  }));
}
function gps(direction = 1): GpsReading[] {
  return Array.from({ length: 11 }, (_, index) => ({
    recorded_at: iso(index), latitude: 43.45, longitude: -80.49,
    speed_mps: direction === 1 ? index * 3 : 40 - index * 4, accuracy_m: 8,
  }));
}
function input(prepared_motion = motion(t => t >= 2 && t <= 4 ? 4 : 0), readings = gps()) {
  return { start_time: iso(0), end_time: iso(10), prepared_motion, readings };
}

test("confirmed acceleration includes signed peak, timestamps, GPS position and rule version", () => {
  const result = detectDrivingEvents(input());
  assert.equal(result.rule_version, "rules-v1-proposed");
  assert.equal(result.preparation_required, false);
  assert.equal(result.events.length, 1);
  assert.equal(result.events[0].type, "harsh_acceleration");
  assert.equal(result.events[0].evidence, "confirmed");
  assert.equal(result.events[0].peak_forward_mps2, 4);
  assert.deepEqual(result.events[0].position, { latitude: 43.45, longitude: -80.49 });
  assert.ok(result.events[0].start_time < result.events[0].end_time);
});

test("braking uses a negative forward threshold and decreasing GPS speed", () => {
  const result = detectDrivingEvents(input(motion(t => t >= 2 && t <= 4 ? -4 : 0), gps(-1)));
  assert.equal(result.events.length, 1);
  assert.equal(result.events[0].type, "harsh_braking");
  assert.equal(result.events[0].evidence, "confirmed");
  assert.equal(result.events[0].peak_forward_mps2, -4);
});

test("both trigger thresholds are inclusive and values just below them do not trigger", () => {
  for (const [value, direction] of [[3, 1], [-3.5, -1]]) {
    assert.equal(detectDrivingEvents(input(motion(() => value), gps(direction))).events.length, 1);
    assert.equal(detectDrivingEvents(input(motion(() => value * 0.999), gps(direction))).events.length, 0);
  }
});

test("a single spike and alternating vibration do not qualify", () => {
  assert.equal(detectDrivingEvents(input(motion(t => t === 2 ? 10 : 0))).events.length, 0);
  assert.equal(detectDrivingEvents(input(motion(t => Math.round(t * 10) % 2 ? 5 : -5))).events.length, 0);
});

test("minimum duration requires 500ms continuously above threshold after smoothing", () => {
  const rules = { smoothing_ms: 100 };
  const short = input(motion(t => t >= 2 && t < 2.5 ? 3 : 0));
  const enough = input(motion(t => t >= 2 && t <= 2.5 ? 3 : 0));
  assert.equal(detectDrivingEvents(short, rules).events.length, 0);
  assert.equal(detectDrivingEvents(enough, rules).events.length, 1);
});

test("continuous manoeuvres and short dips produce one event", () => {
  const rows = motion(t => t >= 2 && t <= 7 && !(t >= 4 && t <= 4.5) ? 4 : 0);
  assert.equal(detectDrivingEvents(input(rows)).events.length, 1);
});

test("same-type events merge below two seconds and stay separate at exactly two seconds", () => {
  const rows = motion(t => t >= 1 && t <= 2 || t >= 4 && t <= 5 ? 3 : 0);
  assert.equal(detectDrivingEvents(input(rows), { smoothing_ms: 100 }).events.length, 2);
  const close = motion(t => t >= 1 && t <= 2 || t >= 3.9 && t <= 5 ? 3 : 0);
  assert.equal(detectDrivingEvents(input(close), { smoothing_ms: 100 }).events.length, 1);
});

test("long motion gaps cannot qualify or merge an event across unavailable data", () => {
  const rows = motion(() => 4).filter(row => row.recorded_at <= iso(2) || row.recorded_at >= iso(3.1));
  assert.equal(detectDrivingEvents(input(rows)).events.length, 2);
});

test("declared background gaps split even densely sampled motion", () => {
  const data = { ...input(motion(() => 4)), motion_gaps: [{ start_time: iso(4), end_time: iso(4.1) }] };
  assert.equal(detectDrivingEvents(data).events.length, 2);
});

test("raw-only trips produce no events and explicitly require preparation", () => {
  assert.deepEqual(detectDrivingEvents(input([])), {
    rule_version: "rules-v1-proposed", preparation_required: true, events: [],
  });
});

test("missing gravity correction or direction verification cannot confirm an event", () => {
  for (const key of ["gravity_removed", "direction_verified"] as const) {
    const rows = motion(() => 4).map(row => ({ ...row, [key]: false }));
    const result = detectDrivingEvents(input(rows));
    assert.equal(result.preparation_required, true);
    assert.equal(result.events[0].evidence, "uncertain");
    assert.ok(result.events[0].reasons.includes("unverified_motion"));
  }
});

test("conflicting GPS direction and flat speed leave candidates uncertain", () => {
  for (const rows of [gps(-1), gps().map(row => ({ ...row, speed_mps: 10 }))]) {
    const result = detectDrivingEvents(input(undefined, rows));
    assert.deepEqual(result.events[0].reasons, ["conflicting_gps"]);
  }
});

test("missing speed, unknown accuracy, poor fixes and GPS gaps do not confirm events", () => {
  for (const readings of [[], gps().map(row => ({ ...row, speed_mps: null })),
    gps().map(row => ({ ...row, accuracy_m: null })), gps().map(row => ({ ...row, accuracy_m: 30.01 })),
    [gps()[0], gps()[10]]]) {
    const event = detectDrivingEvents(input(undefined, readings)).events[0];
    assert.equal(event.evidence, "uncertain");
    assert.deepEqual(event.reasons, ["insufficient_gps"]);
  }
  assert.equal(detectDrivingEvents(input(undefined, gps().map(row => ({ ...row, accuracy_m: 30 })))).events[0].evidence, "confirmed");
});

test("sorting and exact duplicate removal preserve results without mutating caller arrays", () => {
  const data = input();
  const expected = detectDrivingEvents(data);
  const reversed = { ...data, prepared_motion: [...data.prepared_motion].reverse(), readings: [...data.readings].reverse() };
  reversed.prepared_motion.push(reversed.prepared_motion[0]);
  reversed.readings.push(reversed.readings[0]);
  const snapshot = JSON.stringify(reversed);
  assert.deepEqual(detectDrivingEvents(reversed), expected);
  assert.equal(JSON.stringify(reversed), snapshot);
});

test("conflicting duplicate timestamps fail instead of choosing a sensor value", () => {
  const data = input();
  data.prepared_motion.push({ ...data.prepared_motion[0], forward_mps2: 20 });
  assert.throws(() => detectDrivingEvents(data), /Conflicting/);
});

test("invalid numbers, coordinates, dates, trip bounds and configuration are rejected", () => {
  for (const value of [NaN, Infinity]) {
    const data = input();
    data.prepared_motion[0].forward_mps2 = value;
    assert.throws(() => detectDrivingEvents(data), /Invalid/);
  }
  assert.throws(() => detectDrivingEvents({ ...input(), start_time: "2026-02-30T00:00:00Z" }), /timestamp/);
  assert.throws(() => detectDrivingEvents({ ...input(), end_time: iso(0) }), /duration/);
  assert.throws(() => detectDrivingEvents({ ...input(), end_time: iso(2) }), /outside/);
  assert.throws(() => detectDrivingEvents(input(undefined, [{ ...gps()[0], latitude: 91 }])), /GPS/);
  assert.throws(() => detectDrivingEvents(input(), { smoothing_ms: 0 }), /rules/);
});

test("irregular timestamps use elapsed time rather than sample counts", () => {
  const rows = [0, 0.2, 0.5, 0.6, 1, 1.5, 2].map(seconds => ({
    recorded_at: iso(seconds), forward_mps2: 3, gravity_removed: true, direction_verified: true,
  }));
  const event = detectDrivingEvents(input(rows)).events[0];
  assert.equal(event.start_time, iso(0.5));
  assert.equal(event.end_time, iso(2));
});

test("a 120-minute 10Hz fixture preserves event count without truncation", () => {
  const data = { start_time: iso(0), end_time: iso(7200),
    prepared_motion: motion(t => t >= 7100 && t <= 7102 ? 4 : 0, 7200),
    readings: [{ recorded_at: iso(7099), latitude: 43, longitude: -80, speed_mps: 10, accuracy_m: 8 },
      { recorded_at: iso(7103), latitude: 43, longitude: -80, speed_mps: 22, accuracy_m: 8 }] };
  const events = detectDrivingEvents(data).events;
  assert.equal(events.length, 1);
  assert.equal(events[0].evidence, "confirmed");
});
