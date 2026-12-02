import assert from "node:assert/strict";
import { test } from "node:test";
import type { GpsReading } from "../src/types/trip";
import { normalizeGps, type RoadLimit } from "../src/scoring/road-speed-limits";
import { createTomTomSpeedLimitProvider } from "../src/scoring/tomtom-speed-limit-provider";
import { assessSpeeding, detectSpeeding } from "../src/scoring/speeding-detector";

const now = Date.UTC(2026, 10, 22, 12);
const iso = (seconds: number) => new Date(now + seconds * 1000).toISOString();
function gps(length = 11, speed = 60): GpsReading[] {
  return Array.from({ length }, (_, i) => ({ recorded_at: iso(i), latitude: 43.45,
    longitude: -80.49 + i * 0.00005, speed_mps: speed / 3.6, accuracy_m: 8 }));
}
const input = (readings = gps()) => ({ start_time: iso(0), end_time: readings.at(-1)!.recorded_at, readings });
const limits = (rows: GpsReading[], limit = 50): RoadLimit[] => rows.map(row => ({ recorded_at: row.recorded_at,
  source: "tomtom", fetched_at: iso(0), status: "known", road_id: "road-a", confidence: 0.95, limit_kph: limit }));
function response(rows: GpsReading[], change: (data: any) => void = () => {}) {
  const data = { route: [{ properties: { id: "road-a", elementType: "Road", confidence: 0.95,
    speedLimits: { value: 50, unit: "kmph", type: "Maximum" } } }],
    projectedPoints: rows.map(row => ({ type: "Feature", geometry: { type: "Point", coordinates: [row.longitude, row.latitude] },
      properties: { routeIndex: 0, snapResult: "Matched" } })) };
  change(data);
  return Response.json(data);
}
function provider(fetcher: typeof fetch, options = {}) {
  return createTomTomSpeedLimitProvider({ enabled: true, apiKey: "test-only-key", now: () => now, fetcher, ...options });
}
const unknown = (value: RoadLimit, reason: string) => {
  assert.equal(value.status, "unknown");
  if (value.status === "unknown") assert.equal(value.reason, reason);
};

test("disabled or missing credentials makes no request and returns unknown", async () => {
  let calls = 0;
  const fetcher = async () => { calls++; throw new Error("Should not call"); };
  for (const options of [{ enabled: false, apiKey: "test" }, { enabled: true }]) {
    const result = await createTomTomSpeedLimitProvider({ ...options, fetcher }).lookup(gps());
    result.forEach(row => unknown(row, "disabled"));
  }
  assert.equal(calls, 0);
});

test("POST preserves longitude/latitude, original timestamps and server-only key", async () => {
  const rows = gps();
  const p = provider(async (url, options) => {
    const request = new URL(String(url));
    assert.equal(request.origin, "https://api.tomtom.com");
    assert.equal(request.searchParams.get("key"), "test-only-key");
    assert.equal(request.searchParams.get("measurementSystem"), "metric");
    assert.equal(options?.method, "POST");
    assert.equal(options?.redirect, "error");
    const body = JSON.parse(String(options?.body));
    assert.deepEqual(body.points[0].geometry.coordinates, [-80.49, 43.45]);
    assert.equal(body.points[0].properties.timestamp, iso(0));
    return response(rows);
  });
  const result = await p.lookup(rows);
  assert.equal(result.length, rows.length);
  assert.equal(result[0].status, "known");
  assert.ok(!JSON.stringify(result).includes("test-only-key"));
});

test("mph is converted without rounding", async () => {
  const rows = gps();
  const result = await provider(async () => response(rows, data => {
    data.route[0].properties.speedLimits = { value: 35, unit: "mph", type: "Maximum" };
  })).lookup(rows);
  assert.equal(result[0].status, "known");
  if (result[0].status === "known") assert.equal(result[0].limit_kph, 35 * 1.609344);
});

test("missing, recommended and unsupported-unit limits stay unknown", async () => {
  const rows = gps();
  for (const value of [null, { value: 50, unit: "kmph", type: "Recommended" },
    { value: 50, unit: "mps", type: "Maximum" }, { value: 0, unit: "kmph", type: "Maximum" }]) {
    const result = await provider(async () => response(rows, data => { data.route[0].properties.speedLimits = value; })).lookup(rows);
    unknown(result[0], "missing_limit");
  }
});

test("uncertain/parallel-road matches, remote snaps and ferries are unknown", async () => {
  const rows = gps();
  for (const change of [
    (data: any) => { data.route[0].properties.confidence = 0.89; },
    (data: any) => { delete data.route[0].properties.confidence; },
    (data: any) => { data.route[0].properties.elementType = "Ferry"; },
    (data: any) => { data.projectedPoints[0].geometry.coordinates = [-80.5, 43.45]; },
  ]) unknown((await provider(async () => response(rows, change)).lookup(rows))[0], "uncertain_match");
});

test("unmatched points and malformed point/route alignment stay unknown", async () => {
  const rows = gps();
  unknown((await provider(async () => response(rows, data => { data.projectedPoints[0].properties.snapResult = "OffRoad"; })).lookup(rows))[0], "unmatched");
  for (const change of [(data: any) => { data.projectedPoints.pop(); },
    (data: any) => { data.projectedPoints[0].properties.routeIndex = -1; },
    (data: any) => { data.projectedPoints[0].geometry = null; }]) {
    unknown((await provider(async () => response(rows, change)).lookup(rows))[0], "invalid_response");
  }
});

test("poor and missing accuracy break provider batches instead of joining roads", async () => {
  const rows = gps(5);
  rows[2].accuracy_m = null;
  const lengths: number[] = [];
  const result = await provider(async (_url, options) => {
    const points = JSON.parse(String(options?.body)).points;
    lengths.push(points.length);
    return response(points.map((point: any) => ({ longitude: point.geometry.coordinates[0], latitude: point.geometry.coordinates[1] })));
  }).lookup(rows);
  assert.deepEqual(lengths, [2, 2]);
  unknown(result[2], "poor_gps");
});

test("bounded batches overlap once and disagreements at seams become unknown", async () => {
  const rows = gps(501);
  let offset = 0, call = 0;
  const lengths: number[] = [];
  const result = await provider(async (_url, options) => {
    const length = JSON.parse(String(options?.body)).points.length;
    lengths.push(length);
    const selected = rows.slice(offset, offset + length);
    offset += length - 1;
    call++;
    return response(selected, data => { if (call === 2) data.route[0].properties.id = "parallel-road"; });
  }).lookup(rows);
  assert.deepEqual(lengths, [250, 250, 3]);
  assert.equal(result.length, 501);
  unknown(result[249], "uncertain_match");
  unknown(result[498], "uncertain_match");
});

test("per-trip request budget caps network calls", async () => {
  const rows = gps(501);
  let calls = 0;
  const result = await provider(async () => { calls++; return response(rows.slice(0, 250)); }, { maxRequests: 1 }).lookup(rows);
  assert.equal(calls, 1);
  unknown(result[500], "request_budget");
});

test("quota and provider failures stop calls, redact details and retain unknown results", async () => {
  const rows = gps(501);
  for (const status of [401, 429, 503]) {
    let calls = 0;
    const result = await provider(async () => { calls++; return new Response("secret-provider-details", { status }); }).lookup(rows);
    assert.equal(calls, 1);
    unknown(result[500], status === 429 ? "rate_limited" : "unavailable");
    assert.ok(!JSON.stringify(result).includes("secret-provider-details"));
  }
  unknown((await provider(async () => { throw new Error("secret-url-and-key"); }).lookup(gps()))[0], "unavailable");
});

test("timeout aborts the request and becomes unknown without retries", async () => {
  const result = await provider(async (_url, options) => await new Promise<Response>((_resolve, reject) => {
    options!.signal!.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
  }), { timeoutMs: 10 }).lookup(gps());
  unknown(result[0], "timeout");
});

test("invalid JSON and oversized provider bodies are safe unknown responses", async () => {
  for (const body of ["not json", "x".repeat(2 * 1024 * 1024 + 1)]) {
    unknown((await provider(async () => new Response(body)).lookup(gps()))[0], "invalid_response");
  }
});

test("invalid input is rejected before networking; sorting/deduplication does not mutate input", async () => {
  const rows = gps();
  const reversed = [...rows].reverse(); reversed.push(rows[0]);
  const snapshot = JSON.stringify(reversed);
  assert.deepEqual(normalizeGps(reversed), rows);
  assert.equal(JSON.stringify(reversed), snapshot);
  assert.throws(() => normalizeGps([...rows, { ...rows[0], speed_mps: 0 }]), /Conflicting/);
  let calls = 0;
  await assert.rejects(provider(async () => { calls++; throw new Error(); }).lookup([{ ...rows[0], latitude: 91 }]), /Invalid/);
  assert.equal(calls, 0);
});

test("strict tolerance and minimum five-second duration use elapsed intervals", () => {
  for (const speed of [54.999, 55]) {
    const rows = gps(11, speed);
    assert.equal(detectSpeeding(input(rows), limits(rows), now).events.length, 0);
  }
  const short = gps(5, 55.001), enough = gps(6, 55.001);
  assert.equal(detectSpeeding(input(short), limits(short), now).events.length, 0);
  const event = detectSpeeding(input(enough), limits(enough), now).events[0];
  assert.equal(event.speeding_seconds, 5);
  assert.equal(event.limit_kph, 50);
  assert.equal(event.source, "tomtom");
});

test("an interrupted run cannot add time to a later qualifying run", () => {
  const rows = gps(11);
  rows[4].speed_mps = 10;
  const events = detectSpeeding(input(rows), limits(rows), now).events;
  assert.equal(events.length, 1);
  assert.equal(events[0].start_time, iso(5));
  assert.equal(events[0].speeding_seconds, 5);
});

test("three observed seconds below threshold release; recovery padding is not speeding time", () => {
  const rows = gps(25);
  rows.forEach((row, i) => { if (i >= 8 && i <= 12) row.speed_mps = 10; });
  const events = detectSpeeding(input(rows), limits(rows), now).events;
  assert.equal(events.length, 2);
  assert.equal(events[0].end_time, iso(7));
  assert.equal(events[0].speeding_seconds, 7);
});

test("short dips merge within one episode but their duration is excluded", () => {
  const rows = gps(20);
  rows[8].speed_mps = 10;
  const events = detectSpeeding(input(rows), limits(rows), now).events;
  assert.equal(events.length, 1);
  assert.equal(events[0].speeding_seconds, 17);
});

test("road and limit changes reset qualification and the crossing interval is unknown", () => {
  for (const changeRoad of [true, false]) {
    const rows = gps(15), known = limits(rows);
    for (let i = 7; i < known.length; i++) {
      const row = known[i];
      if (row.status === "known") { if (changeRoad) row.road_id = "road-b"; else row.limit_kph = 40; }
    }
    const result = detectSpeeding(input(rows), known, now);
    assert.equal(result.events.length, 2);
    assert.equal(result.coverage.unknown_seconds, 1);
  }
});

test("unknown limits and stale or future evidence break episodes and do not imply compliant coverage", () => {
  const rows = gps(15);
  for (const fetched of [iso(-301), iso(1)]) {
    const known = limits(rows).map(row => ({ ...row, fetched_at: fetched }));
    const result = detectSpeeding(input(rows), known, now);
    assert.equal(result.events.length, 0);
    assert.equal(result.status, "partial");
    assert.equal(result.coverage.unknown_seconds, 14);
  }
  const known = limits(rows);
  known[7] = { ...known[7], status: "unknown", reason: "unmatched" };
  assert.equal(detectSpeeding(input(rows), known, now).events.length, 2);
});

test("GPS gaps, unknown accuracy and unobserved trip edges never gain coverage", () => {
  const rows = gps(15).filter((_, i) => i < 4 || i > 10);
  const result = detectSpeeding({ ...input(rows), start_time: iso(-2), end_time: iso(16) }, limits(rows), now);
  assert.equal(result.events.length, 0);
  assert.equal(result.coverage.trip_seconds, 18);
  assert.equal(result.coverage.known_limit_seconds, 6);
  assert.equal(result.coverage.unknown_seconds, 12);
});

test("provider and detector compose without updating or scoring a trip", async () => {
  const rows = gps(); const data = input(rows); const snapshot = JSON.stringify(data);
  const result = await assessSpeeding(data, provider(async () => response(rows)), () => now);
  assert.equal(result.events.length, 1);
  assert.equal(result.status, "covered");
  assert.equal(result.coverage.known_limit_fraction, 1);
  assert.equal(JSON.stringify(data), snapshot);
  assert.equal("score" in result, false);
});

test("unexpected provider exceptions yield partial unknown coverage", async () => {
  const result = await assessSpeeding(input(), { async lookup() { throw new Error("private failure"); } }, () => now);
  assert.equal(result.events.length, 0);
  assert.equal(result.coverage.unknown_seconds, 10);
  assert.ok(!JSON.stringify(result).includes("private failure"));
});

test("moving coverage excludes stationary intervals and does not fabricate a zero-denominator ratio", () => {
  const rows = gps(11, 0);
  const result = detectSpeeding(input(rows), limits(rows), now);
  assert.equal(result.coverage.known_limit_seconds, 10);
  assert.equal(result.coverage.moving_gps_seconds, 0);
  assert.equal(result.coverage.known_moving_limit_fraction, null);
});

test("five-second GPS intervals qualify; longer intervals are unavailable", () => {
  const rows = [gps()[0], { ...gps()[5], recorded_at: iso(5) }];
  assert.equal(detectSpeeding(input(rows), limits(rows), now).events.length, 1);
  rows[1].recorded_at = iso(5.001);
  const result = detectSpeeding(input(rows), limits(rows), now);
  assert.equal(result.events.length, 0);
  assert.equal(result.coverage.known_limit_seconds, 0);
});

test("a seam cannot upgrade an earlier uncertain match to known", async () => {
  const rows = gps(251);
  let offset = 0, call = 0;
  const result = await provider(async (_url, options) => {
    const length = JSON.parse(String(options?.body)).points.length;
    const selected = rows.slice(offset, offset + length);
    offset += length - 1;
    return response(selected, data => {
      if (++call === 1) data.projectedPoints.at(-1).properties.snapResult = "OffRoad";
    });
  }).lookup(rows);
  unknown(result[249], "uncertain_match");
  assert.equal(result[248].status, "known");
  assert.equal(result[250].status, "known");
});

test("provider deadline bounds an abort-ignoring fetch and ignores its late response", async () => {
  const rows = gps(501);
  let resolve!: (response: Response) => void;
  let signal: AbortSignal | null | undefined, calls = 0;
  const result = await provider(async (_url, options) => {
    calls++; signal = options?.signal;
    return new Promise<Response>(done => { resolve = done; });
  }, { timeoutMs: 10 }).lookup(rows);
  assert.equal(calls, 1);
  assert.equal(signal?.aborted, true);
  result.forEach(row => unknown(row, "timeout"));
  resolve(response(rows.slice(0, 250)));
  await new Promise(done => setTimeout(done, 0));
  result.forEach(row => unknown(row, "timeout"));
});

test("provider deadline also bounds a stalled body and stalled error-body cleanup", async () => {
  for (const status of [200, 503]) {
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      pull() { return new Promise(() => {}); },
      cancel() { cancelled = true; return new Promise(() => {}); },
    });
    const result = await provider(async () => new Response(body, { status }), { timeoutMs: 10 }).lookup(gps());
    result.forEach(row => unknown(row, status === 200 ? "timeout" : "unavailable"));
    assert.equal(cancelled, true);
  }
});
