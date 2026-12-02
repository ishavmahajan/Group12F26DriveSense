import type { GpsReading } from "../types/trip";
import { timestamp } from "../validation/trip-upload-validation";
import { normalizeGps, usableGps, type RoadLimit, type SpeedLimitProvider } from "./road-speed-limits";

export type SpeedingEvent = {
  type: "speeding"; start_time: string; end_time: string; speeding_seconds: number;
  peak_speed_kph: number; limit_kph: number; road_id: string; source: "tomtom";
  position: { latitude: number; longitude: number };
};
export type SpeedingAssessment = {
  rule_version: "rules-v1-proposed"; status: "partial" | "covered";
  events: SpeedingEvent[]; limits: RoadLimit[];
  coverage: { trip_seconds: number; usable_gps_seconds: number; known_limit_seconds: number;
    unknown_seconds: number; known_limit_fraction: number; moving_gps_seconds: number;
    known_moving_limit_seconds: number; known_moving_limit_fraction: number | null };
};

export function detectSpeeding(input: { start_time: string; end_time: string; readings: GpsReading[] },
  limits: RoadLimit[], now = Date.now()): SpeedingAssessment {
  const start = timestamp(input.start_time);
  const end = timestamp(input.end_time);
  if (!start || !end || Date.parse(end) <= Date.parse(start)) throw new Error("Invalid trip boundaries.");
  const rows = normalizeGps(input.readings);
  const startMs = Date.parse(start), endMs = Date.parse(end);
  if (rows.some(row => Date.parse(row.recorded_at) < startMs || Date.parse(row.recorded_at) > endMs)) throw new Error("GPS is outside trip.");
  if (limits.length !== rows.length || limits.some((limit, index) => limit.recorded_at !== rows[index].recorded_at)) {
    throw new Error("Road limits must align with normalized GPS input.");
  }
  const known = (limit: RoadLimit) => {
    const fetched = timestamp(limit.fetched_at);
    return limit.source === "tomtom" && limit.status === "known" &&
      Number.isFinite(limit.limit_kph) && limit.limit_kph > 0 && typeof limit.road_id === "string" && !!limit.road_id.trim() &&
      Number.isFinite(limit.confidence) && limit.confidence >= 0.9 && limit.confidence <= 1 &&
      fetched !== null && now - Date.parse(fetched) >= 0 && now - Date.parse(fetched) <= 300000;
  };
  const events: SpeedingEvent[] = [];
  let candidate: SpeedingEvent | null = null;
  let continuous = 0, recovery = 0;
  let qualified = false;
  let usableGpsSeconds = 0, knownSeconds = 0, movingSeconds = 0, knownMovingSeconds = 0;
  const finish = () => {
    if (candidate && qualified) events.push(candidate);
    candidate = null; continuous = 0; recovery = 0; qualified = false;
  };
  for (let i = 1; i < rows.length; i += 1) {
    const previous = rows[i - 1], row = rows[i];
    const duration = (Date.parse(row.recorded_at) - Date.parse(previous.recorded_at)) / 1000;
    const gpsUsable = duration <= 5 && usableGps(previous) && usableGps(row) && previous.speed_mps != null && row.speed_mps != null;
    if (!gpsUsable) { finish(); continue; }
    usableGpsSeconds += duration;
    const moving = previous.speed_mps! > 0 && row.speed_mps! > 0;
    if (moving) movingSeconds += duration;
    const before = limits[i - 1], limit = limits[i];
    if (!known(before) || !known(limit) || before.status !== "known" || limit.status !== "known" ||
      before.road_id !== limit.road_id || before.limit_kph !== limit.limit_kph) { finish(); continue; }
    knownSeconds += duration;
    if (moving) knownMovingSeconds += duration;
    const over = previous.speed_mps! * 3.6 > limit.limit_kph + 5 && row.speed_mps! * 3.6 > limit.limit_kph + 5;
    const under = previous.speed_mps! * 3.6 <= limit.limit_kph + 5 && row.speed_mps! * 3.6 <= limit.limit_kph + 5;
    if (over) {
      if (!candidate) candidate = { type: "speeding", start_time: previous.recorded_at, end_time: row.recorded_at,
        speeding_seconds: 0, peak_speed_kph: 0, limit_kph: limit.limit_kph, road_id: limit.road_id, source: "tomtom",
        position: { latitude: previous.latitude, longitude: previous.longitude } };
      continuous += duration;
      qualified ||= continuous >= 5;
      recovery = 0;
      candidate.end_time = row.recorded_at;
      candidate.speeding_seconds += duration;
      candidate.peak_speed_kph = Math.max(candidate.peak_speed_kph, previous.speed_mps! * 3.6, row.speed_mps! * 3.6);
    } else {
      // A short dip can extend an existing event, but cannot join unqualified runs.
      if (!qualified) { finish(); continue; }
      recovery = under ? recovery + duration : 0;
      if (recovery >= 3) finish();
    }
  }
  finish();
  const total = (endMs - startMs) / 1000;
  return { rule_version: "rules-v1-proposed", status: knownSeconds === total ? "covered" : "partial", events, limits,
    coverage: { trip_seconds: total, usable_gps_seconds: usableGpsSeconds, known_limit_seconds: knownSeconds,
      unknown_seconds: total - knownSeconds, known_limit_fraction: total ? knownSeconds / total : 0,
      moving_gps_seconds: movingSeconds, known_moving_limit_seconds: knownMovingSeconds,
      known_moving_limit_fraction: movingSeconds ? knownMovingSeconds / movingSeconds : null } };
}

export async function assessSpeeding(input: { start_time: string; end_time: string; readings: GpsReading[] },
  provider: SpeedLimitProvider, now: () => number = Date.now): Promise<SpeedingAssessment> {
  const rows = normalizeGps(input.readings);
  // Check boundaries before enrichment. No saved trip is changed by this function.
  detectSpeeding({ ...input, readings: rows }, rows.map(row => ({ recorded_at: row.recorded_at,
    fetched_at: new Date(now()).toISOString(), source: "tomtom", status: "unknown", reason: "disabled" })), now());
  let limits: RoadLimit[];
  try { limits = await provider.lookup(rows); }
  catch { limits = rows.map(row => ({ recorded_at: row.recorded_at, fetched_at: new Date(now()).toISOString(),
    source: "tomtom", status: "unknown", reason: "unavailable" })); }
  return detectSpeeding({ ...input, readings: rows }, limits, now());
}
