import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { test, before, after } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createApp } from "../src/app";
import { createRuleBasedScoringAdapter, scoreFormula } from "../src/scoring/rule-based-scoring-adapter";
import { isRuleBasedScore } from "../src/validation/rule-based-score-validation";
import { createTomTomSpeedLimitProvider } from "../src/scoring/tomtom-speed-limit-provider";
import { scoringMode } from "../src/scoring/scoring-mode";
import { createScoringService } from "../src/scoring/scoring-service";
import { createScoringQueryService } from "../src/scoring/score-query-service";
import { createScoringAttemptRepository } from "../src/repositories/scoring-attempt-repository";
import type { ScoringRepository } from "../src/repositories/scoring-repository";
import type { TripRepository } from "../src/repositories/trip-repository";
import type { ScoringInput, DrivingScore } from "../src/types/scoring";
import type { RuleBasedScore } from "../src/types/rule-based-score";
import type { ForwardAcceleration } from "../src/scoring/driving-event-detector";
import type { SpeedLimitProvider } from "../src/scoring/road-speed-limits";

const epoch = Date.UTC(2026, 10, 22, 12);
const iso = (seconds: number) => new Date(epoch + seconds * 1000).toISOString();
const clock = () => epoch + 61000;
const driver = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
function trip(): ScoringInput {
  return { trip_id: randomUUID(), start_time: iso(0), end_time: iso(60), motion_readings: [],
    readings: Array.from({ length: 61 }, (_, i) => ({ recorded_at: iso(i), latitude: 43 + i * 0.0001,
      longitude: -80, speed_mps: 12, accuracy_m: 8 })) };
}
const prepared = (): ForwardAcceleration[] => Array.from({ length: 601 }, (_, i) => ({
  recorded_at: iso(i / 10), forward_mps2: 0, gravity_removed: true, direction_verified: true,
}));
const known: SpeedLimitProvider = { async lookup(rows) { return rows.map(row => ({
  recorded_at: row.recorded_at, source: "tomtom", fetched_at: iso(61), status: "known", limit_kph: 50,
  road_id: "synthetic-road", confidence: 1,
})); } };
const disabled = createTomTomSpeedLimitProvider();
async function calculate(data = trip(), motion = prepared(), provider = known): Promise<RuleBasedScore> {
  return await createRuleBasedScoringAdapter(provider, { now: clock, prepareMotion: async () => motion }).score(data) as RuleBasedScore;
}

test("formula matches worked examples, one-km floor, final rounding and clamps", () => {
  assert.equal(scoreFormula(10, 0, 0, 0).value, 100);
  assert.deepEqual(scoreFormula(10, 2, 1, 30), { value: 99, deductions: { acceleration: 4, braking: 3, speeding: 3, total: 10 } });
  assert.equal(scoreFormula(1, 2, 1, 30).value, 90);
  assert.equal(scoreFormula(0.5, 2, 1, 30).value, 90);
  assert.equal(scoreFormula(2, 0, 0, 11).value, 99);
  assert.equal(scoreFormula(1, 999, 999, 999).value, 0);
  assert.throws(() => scoreFormula(NaN, 0, 0, 0));
  assert.throws(() => scoreFormula(1, 0.5, 0, 0));
});

test("identical sufficient fixtures yield a stable rule-based score and breakdown", async () => {
  const data = trip();
  const first = await calculate(data);
  assert.equal(first.value, 100);
  assert.equal(first.details.status, "sufficient");
  assert.deepEqual(await calculate(data), first);
  assert.ok(isRuleBasedScore(first, data.trip_id));
  assert.equal(first.details.coverage.motion_fraction, 1);
  assert.equal(first.details.coverage.road_limit_fraction, 1);
});

test("raw sensor data without preparation returns no numeric score", async () => {
  const data = trip();
  data.motion_readings = [{ recorded_at: iso(1), accel_x: 99, accel_y: 99, accel_z: 99, unit: "g" }];
  const result = await createRuleBasedScoringAdapter(disabled, { now: clock }).score(data) as RuleBasedScore;
  assert.equal(result.value, null);
  assert.equal(result.details.status, "insufficient_data");
  assert.ok(result.details.reasons.includes("motion_preparation_required"));
  assert.ok(isRuleBasedScore(result, data.trip_id));
});

test("80 percent motion boundary is inclusive and missing coverage is time based", async () => {
  const data = trip();
  const exact = prepared().filter(row => row.recorded_at <= iso(48));
  assert.equal((await calculate(data, exact)).value, 100);
  assert.equal((await calculate(data, exact.slice(0, -1))).value, null);
});

test("declared gaps invalidate motion coverage even when samples exist", async () => {
  const data = trip();
  data.upload_metadata = { requested_motion_hz: 10, motion_unit: "g", recording_mode: "mixed",
    motion_sensor_available_at_start: true, motion_gaps: [{ start_time: iso(10), end_time: iso(35), reason: "background_suspended" }] };
  const result = await calculate(data);
  assert.equal(result.value, null);
  assert.ok(result.details.reasons.includes("motion_coverage_low"));
});

test("missing limits, short trips, stationary trips and no GPS remain insufficient", async () => {
  const noLimits = await calculate(trip(), prepared(), disabled);
  assert.ok(noLimits.details.reasons.includes("road_limit_coverage_low"));
  const short = trip(); short.end_time = iso(59); short.readings.pop();
  const shortResult = await calculate(short, prepared().filter(row => row.recorded_at <= iso(59)));
  assert.ok(shortResult.details.reasons.includes("trip_too_short"));
  const stationary = trip(); stationary.readings.forEach(row => { row.latitude = 43; row.speed_mps = 0; });
  assert.equal((await calculate(stationary)).value, null);
  const empty = trip(); empty.readings = [];
  assert.equal((await calculate(empty)).details.coverage.gps_fraction, 0);
});

test("GPS teleport and missing accuracy cannot create usable distance", async () => {
  const data = trip(); data.readings.forEach((row, i) => { row.latitude = i % 2 ? 45 : 43; });
  const result = await calculate(data);
  assert.equal(result.details.coverage.distance_km, 0);
  assert.equal(result.value, null);
  data.readings.forEach(row => { row.accuracy_m = null; });
  assert.equal((await calculate(data)).details.coverage.gps_seconds, 0);
});

test("uncertain motion events are retained without deductions", async () => {
  const data = trip();
  const motion = prepared().map((row, i) => ({ ...row, forward_mps2: i > 100 && i < 140 ? 4 : 0,
    direction_verified: !(i > 100 && i < 140) }));
  const result = await calculate(data, motion);
  assert.ok(result.details.events.some(event => "evidence" in event && event.evidence === "uncertain"));
  assert.equal(result.details.deductions.acceleration, 0);
  assert.ok(isRuleBasedScore(result, data.trip_id));
});

test("tampered score, deductions, coverage, unknown event type and false sufficient state are rejected", async () => {
  const valid = await calculate();
  for (const mutate of [
    (value: any) => { value.value = 75; },
    (value: any) => { value.details.deductions.total = 20; },
    (value: any) => { value.details.coverage.motion_seconds = 900; },
    (value: any) => { value.details.events = [{ type: "fake" }]; },
    (value: any) => { value.details.coverage.road_limit_fraction = 0; },
  ]) {
    const value = structuredClone(valid); mutate(value);
    assert.equal(isRuleBasedScore(value, value.trip_id), false);
  }
});

test("runtime mode requires explicit real mode and confines mock to development", () => {
  assert.equal(scoringMode({}), "disabled");
  assert.equal(scoringMode({ SCORING_MODE: "rule_based", NODE_ENV: "production" }), "rule_based");
  assert.equal(scoringMode({ SCORING_MODE: "mock", NODE_ENV: "development" }), "mock");
  assert.throws(() => scoringMode({ SCORING_MODE: "mock", NODE_ENV: "production" }));
  assert.throws(() => scoringMode({ SCORING_MODE: "external" }));
});

const db = new PGlite();
const inputs = new Map<string, ScoringInput>();
const client = { async rpc(name: string, args: Record<string, unknown>) {
  const signatures: Record<string, string[]> = {
    claim_trip_scoring: ["p_driver_id", "p_trip_id", "p_attempt_id"],
    complete_rule_based_assessment: ["p_driver_id", "p_trip_id", "p_attempt_id", "p_value", "p_scored_at", "p_details"],
    complete_trip_scoring: ["p_driver_id", "p_trip_id", "p_attempt_id", "p_value", "p_source", "p_scored_at"],
    fail_trip_scoring: ["p_driver_id", "p_trip_id", "p_attempt_id", "p_failure_code"],
  };
  const keys = signatures[name]; if (!keys) throw new Error("Unexpected RPC");
  try {
    const result = await db.query<{ result: any }>(`SELECT public.${name}(${keys.map((_, i) => "$" + (i + 1)).join(",")}) AS result`,
      keys.map(key => args[key] !== null && typeof args[key] === "object" ? JSON.stringify(args[key]) : args[key]));
    return { data: result.rows[0].result, error: null };
  } catch (error) { return { data: null, error: { message: String(error) } }; }
} } as unknown as SupabaseClient;
const attempts = createScoringAttemptRepository(client);
const repository: ScoringRepository = {
  async findInput(owner, id) { return { data: owner === driver ? inputs.get(id) ?? null : null, error: null }; },
  async findScore(owner, id) {
    const result = await db.query<any>("SELECT s.* FROM public.driving_scores s JOIN public.trips t USING(trip_id) WHERE s.trip_id=$1 AND t.driver_id=$2", [id, owner]);
    const row = result.rows[0];
    return { data: row ? { ...row, value: row.value === null ? null : Number(row.value), scored_at: new Date(row.scored_at).toISOString() } as DrivingScore : null, error: null };
  },
  async saveScore() { throw new Error("Untracked writes forbidden"); },
};
const trips: TripRepository = {
  async findCompleted(owner, id) { const result = await db.query<any>("SELECT * FROM public.trips WHERE driver_id=$1 AND trip_id=$2 AND end_time IS NOT NULL", [owner, id]); return { data: result.rows[0] ?? null, error: null }; },
  async listCompleted() { return { data: [], error: null }; }, async save() { throw new Error("Not used"); },
};
const service = createScoringService(repository, createRuleBasedScoringAdapter(disabled, { now: clock }), attempts, "rules-v1-proposed");
const query = createScoringQueryService(trips, repository);
const app = createApp({ tripApiEnabled: true, tripRepository: trips, scoringService: service, scoringQueryService: query,
  authenticate: (req, res, next) => { const token = req.get("authorization"); if (token !== `Bearer ${driver}` && token !== `Bearer ${other}`) { res.sendStatus(401); return; } res.locals.userId = token.slice(7); next(); } });
let server: ReturnType<typeof app.listen>, url: string;
before(async () => {
  await db.exec("CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS; CREATE SCHEMA auth; CREATE TABLE auth.users(id UUID PRIMARY KEY);");
  const directory = new URL("../sql/", import.meta.url);
  for (const file of readdirSync(directory).filter(file => file.endsWith(".sql")).sort()) await db.exec(readFileSync(new URL(file, directory), "utf8"));
  await db.query("INSERT INTO auth.users VALUES ($1),($2)", [driver, other]);
  await db.query("INSERT INTO public.drivers VALUES ($1,'A'),($2,'B')", [driver, other]);
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", resolve); });
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => { await new Promise<void>(resolve => server.close(() => resolve())); await db.close(); });
async function save(data = trip()) {
  inputs.set(data.trip_id, data);
  await db.query("INSERT INTO public.trips(trip_id,driver_id,start_time,end_time) VALUES($1,$2,$3,$4)", [data.trip_id, driver, data.start_time, data.end_time]);
  return data;
}
const request = (id: string, method = "GET", owner = driver) => fetch(`${url}/trips/${id}/score`, { method, headers: { Authorization: `Bearer ${owner}` } });

test("GPS driving score keeps sustained speeding on verified roads and persists separately from smoothness", async () => {
  const data = await save();
  data.readings.forEach(row => { row.speed_mps = 20; });
  const partial: SpeedLimitProvider = { async lookup(rows) {
    return (await known.lookup(rows)).map((limit, i) => i <= 5 ? limit : {
      recorded_at: limit.recorded_at, fetched_at: iso(61), source: "tomtom", status: "unknown", reason: "unmatched",
    });
  } };
  const fallback = (provider: SpeedLimitProvider) => createRuleBasedScoringAdapter(provider, { now: clock, gpsFallback: true });
  const smooth = await fallback(disabled).score(data) as RuleBasedScore;
  assert.equal(smooth.value, 100);
  assert.equal(smooth.details.coverage.road_limit_fraction, 0);
  assert.deepEqual(smooth.details.events, []);
  assert.ok(isRuleBasedScore(smooth, data.trip_id));

  const score = await fallback(partial).score(data) as RuleBasedScore;
  assert.equal(score.value, 99);
  assert.deepEqual(score.details.gps_smoothness, { acceleration_events: 0, braking_events: 0 });
  assert.equal(score.details.coverage.road_limit_fraction, 5 / 60);
  assert.equal(score.details.events.length, 1);
  assert.equal(score.details.deductions.speeding, 0.5);
  assert.ok(isRuleBasedScore(score, data.trip_id));
  assert.equal(isRuleBasedScore({ ...score, value: 100 }, data.trip_id), false);

  const token = randomUUID();
  assert.equal((await attempts.claim(driver, data.trip_id, token)).data, "claimed");
  assert.equal((await attempts.complete(driver, token, score)).data, data.trip_id);
  const body = await (await request(data.trip_id)).json() as { score: RuleBasedScore };
  assert.deepEqual(body.score, score);
});

test("HTTP persists and retrieves an owned insufficient assessment with no numeric score", async () => {
  const data = await save();
  const response = await request(data.trip_id, "POST"); assert.equal(response.status, 200);
  const body = await response.json() as any;
  assert.equal(body.scoring_status, "insufficient_data"); assert.equal(body.score, null);
  assert.equal(body.assessment.source, "rule_based"); assert.equal(body.assessment.value, null);
  assert.deepEqual(await (await request(data.trip_id)).json(), body);
  assert.deepEqual(await (await request(data.trip_id, "POST")).json(), body);
  const rows = await db.query<any>("SELECT COUNT(*)::int n FROM public.driving_scores WHERE trip_id=$1", [data.trip_id]);
  assert.equal(rows.rows[0].n, 1);
});

test("missing GPS is a persisted insufficient result in real mode, not a mock fallback", async () => {
  const data = trip(); data.readings = []; await save(data);
  const body = await (await request(data.trip_id, "POST")).json() as any;
  assert.equal(body.scoring_status, "insufficient_data");
  assert.equal(body.assessment.details.coverage.gps_seconds, 0);
});

test("ownership and authentication guard both real-result endpoints", async () => {
  const data = await save();
  for (const method of ["GET", "POST"]) {
    assert.equal((await request(data.trip_id, method, other)).status, 404);
    assert.equal((await fetch(`${url}/trips/${data.trip_id}/score`, { method })).status, 401);
  }
  assert.equal((await db.query<any>("SELECT COUNT(*)::int n FROM public.driving_scores WHERE trip_id=$1", [data.trip_id])).rows[0].n, 0);
});

test("stale attempts cannot persist and service role can complete atomically", async () => {
  const data = await save(); const old = randomUUID(), current = randomUUID();
  await attempts.claim(driver, data.trip_id, old);
  await db.query("UPDATE public.trips SET scoring_started_at=now()-INTERVAL '3 minutes' WHERE trip_id=$1", [data.trip_id]);
  assert.equal((await attempts.claim(driver, data.trip_id, current)).data, "claimed");
  const score = await calculate(data);
  assert.ok((await attempts.complete(driver, old, score)).error);
  await db.exec("SET ROLE service_role");
  try { assert.equal((await attempts.complete(driver, current, score)).data, data.trip_id); }
  finally { await db.exec("RESET ROLE"); }
  assert.equal((await attempts.fail(driver, data.trip_id, old, "timeout")).data, false);
  const body = await (await request(data.trip_id)).json() as any;
  assert.equal(body.scoring_status, "completed"); assert.equal(body.score.value, 100);
  assert.equal(body.score.details.rule_version, "rules-v1-proposed");
});

test("database rejects invalid assessment shape and rolls back completion", async () => {
  const data = await save(), token = randomUUID(); await attempts.claim(driver, data.trip_id, token);
  const score = await calculate(data); score.details.status = "insufficient_data";
  assert.ok((await attempts.complete(driver, token, score)).error);
  const result = await db.query<any>("SELECT scoring_status FROM public.trips WHERE trip_id=$1", [data.trip_id]);
  assert.equal(result.rows[0].scoring_status, "processing");
  assert.equal((await db.query<any>("SELECT COUNT(*)::int n FROM public.driving_scores WHERE trip_id=$1", [data.trip_id])).rows[0].n, 0);
});

test("authenticated database role cannot execute assessment completion or read results", async () => {
  await db.exec("SET ROLE authenticated");
  try {
    await assert.rejects(db.query("SELECT * FROM public.driving_scores"), /permission denied/);
    await assert.rejects(db.query("SELECT public.complete_rule_based_assessment($1,$2,$3,NULL,now(),'{}')", [driver, randomUUID(), randomUUID()]), /permission denied/);
  } finally { await db.exec("RESET ROLE"); }
});

test("existing mock results remain labelled and require a controlled rescore in real mode", async () => {
  const data = await save(), token = randomUUID(); await attempts.claim(driver, data.trip_id, token);
  await attempts.complete(driver, token, { trip_id: data.trip_id, value: 75, source: "mock", scored_at: iso(61) });
  const response = await request(data.trip_id, "POST"); assert.equal(response.status, 503);
  assert.match(JSON.stringify(await response.json()), /controlled rescore/);
  const get = await (await request(data.trip_id)).json() as any;
  assert.equal(get.score.source, "mock"); assert.equal(get.score.value, 75);
});

test("confirmed acceleration, braking and speeding drive stored deductions", async () => {
  for (const direction of [1, -1]) {
    const data = trip();
    data.readings.forEach((row, i) => { row.speed_mps = direction === 1 ? 8 + i / 10 : 15 - i / 10; });
    const motion = prepared().map((row, i) => ({ ...row, forward_mps2: i >= 100 && i <= 140 ? direction * 4 : 0 }));
    const result = await calculate(data, motion);
    assert.equal(result.value, direction === 1 ? 98 : 97);
    assert.equal(result.details.deductions.total, direction === 1 ? 2 : 3);
    assert.ok(isRuleBasedScore(result, data.trip_id));
  }
  const data = trip(); data.readings.forEach(row => { row.speed_mps = 30; });
  const result = await calculate(data);
  assert.equal(result.details.deductions.speeding, 6);
  assert.equal(result.value, 94);
  assert.ok(isRuleBasedScore(result, data.trip_id));
});

test("GPS and road-limit eligibility include exactly 80 percent and exclude below it", async () => {
  for (const missing of [11, 12]) {
    const data = trip(); data.readings = data.readings.filter((_, i) => i === 0 || i > missing);
    assert.equal((await calculate(data)).value, missing === 11 ? 100 : null);
  }
  for (const missing of [11, 12]) {
    const partial: SpeedLimitProvider = { async lookup(rows) {
      return (await known.lookup(rows)).map((row, i) => i <= missing ? {
        recorded_at: row.recorded_at, fetched_at: iso(61), source: "tomtom" as const,
        status: "unknown" as const, reason: "unmatched" as const,
      } : row);
    } };
    const result = await calculate(trip(), prepared(), partial);
    assert.equal(result.value, missing === 11 ? 100 : null);
  }
});

test("simultaneous real submissions persist one assessment and a failed read cannot undo it", async () => {
  const data = await save();
  const responses = await Promise.all([request(data.trip_id, "POST"), request(data.trip_id, "POST")]);
  assert.deepEqual(responses.map(response => response.status), [200, 200]);
  assert.deepEqual(await responses[0].json(), await responses[1].json());
  const broken = createScoringService({ ...repository, async findScore() { return { data: null, error: { message: "private database" } }; } },
    createRuleBasedScoringAdapter(disabled, { now: clock }), attempts, "rules-v1-proposed");
  await assert.rejects(broken.submit(driver, data.trip_id), /retrieve/);
  assert.equal((await (await request(data.trip_id)).json() as any).scoring_status, "insufficient_data");
});

test("wrong-owner completion cannot alter another driver's pending trip", async () => {
  const data = await save(), token = randomUUID(); await attempts.claim(driver, data.trip_id, token);
  const result = await attempts.complete(other, token, await calculate(data));
  assert.ok(result.error);
  assert.equal((await db.query<any>("SELECT scoring_status FROM public.trips WHERE trip_id=$1", [data.trip_id])).rows[0].scoring_status, "processing");
});


test("event ordering uses elapsed time across timezone offsets and rejects sub-duration motion", async () => {
  const score = await calculate();
  const event = { type: "harsh_acceleration", evidence: "uncertain", reasons: ["unverified_motion"],
    peak_forward_mps2: 4, position: null,
    start_time: "2026-11-22T12:00:10+01:00", end_time: "2026-11-22T11:00:11Z" };
  score.details.events = [event as any];
  assert.equal(isRuleBasedScore(score, score.trip_id), true);
  event.start_time = "2026-11-22T11:00:10Z";
  event.end_time = "2026-11-22T12:00:09+01:00";
  assert.equal(isRuleBasedScore(score, score.trip_id), false);
  event.end_time = "2026-11-22T11:00:10.499Z";
  assert.equal(isRuleBasedScore(score, score.trip_id), false);
});
