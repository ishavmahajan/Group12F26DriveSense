import { MIN_GPS_SPEED_COVERAGE } from "../scoring/gps-speed-assessment";
import type { RuleBasedScore } from "../types/rule-based-score";
import { GPS_DRIVING_RULE_VERSION, gpsDrivingFormula, scoreFormula } from "../scoring/rule-based-scoring-adapter";
import { timestamp } from "./trip-upload-validation";

const object = (value: unknown): value is Record<string, any> => value !== null && typeof value === "object" && !Array.isArray(value);
const nonnegative = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;
const close = (a: number, b: number) => Math.abs(a - b) < 1e-8;
export function isRuleBasedScore(value: unknown, tripId: string): value is RuleBasedScore {
  if (!object(value) || value.source !== "rule_based" || typeof value.trip_id !== "string" ||
    value.trip_id.toLowerCase() !== tripId.toLowerCase() || !timestamp(value.scored_at) || !object(value.details)) return false;
  const d = value.details, c = d.coverage;
  if (d.engine_version !== "drivesense-v1" || !["rules-v1-proposed", "rules-v2-gps-fallback", "rules-v3-gps-70", GPS_DRIVING_RULE_VERSION].includes(d.rule_version) ||
    !["sufficient", "insufficient_data"].includes(d.status) || !Array.isArray(d.reasons) ||
    new Set(d.reasons).size !== d.reasons.length || !Array.isArray(d.events) || d.events.length > 10000 || !object(c) || !object(d.deductions)) return false;
  for (const key of ["trip_seconds", "distance_km", "gps_seconds", "moving_seconds", "motion_seconds", "known_limit_seconds", "gps_fraction"]) {
    if (!nonnegative(c[key])) return false;
  }
  const gpsDriving = d.rule_version === GPS_DRIVING_RULE_VERSION && d.gps_smoothness !== undefined;
  const roadMoving = gpsDriving ? c.road_limit_moving_seconds : c.moving_seconds;
  if (!nonnegative(roadMoving) || roadMoving > c.trip_seconds + 1e-8 ||
    (!gpsDriving && c.road_limit_moving_seconds !== undefined) ||
    c.trip_seconds <= 0 || c.trip_seconds > 7200 || c.gps_seconds > c.trip_seconds + 1e-8 ||
    c.moving_seconds > c.gps_seconds + 1e-8 || c.motion_seconds > c.moving_seconds + 1e-8 ||
    c.known_limit_seconds > roadMoving + 1e-8 || !close(c.gps_fraction, c.gps_seconds / c.trip_seconds)) return false;
  for (const [key, numerator, denominator] of [
    ["motion_fraction", c.motion_seconds, c.moving_seconds],
    ["road_limit_fraction", c.known_limit_seconds, roadMoving],
  ]) {
    if (!denominator ? c[key] !== null : !nonnegative(c[key]) || !close(c[key], numerator / denominator)) return false;
  }
  if (d.gps_smoothness !== undefined) {
    const gps = d.gps_smoothness;
    const minimumCoverage = d.rule_version === "rules-v2-gps-fallback" ? 0.8 : MIN_GPS_SPEED_COVERAGE;
    if (!["rules-v2-gps-fallback", "rules-v3-gps-70", GPS_DRIVING_RULE_VERSION].includes(d.rule_version) ||
      d.status !== "sufficient" || d.reasons.length ||
      c.trip_seconds < 60 || c.distance_km < 0.5 || c.gps_fraction < minimumCoverage || c.moving_seconds < 30 ||
      c.motion_seconds !== 0 || (!gpsDriving && (c.known_limit_seconds !== 0 || d.events.length)) || !object(gps) ||
      !nonnegative(gps.acceleration_events) || !Number.isSafeInteger(gps.acceleration_events) ||
      !nonnegative(gps.braking_events) || !Number.isSafeInteger(gps.braking_events) ||
      2 * (gps.acceleration_events + gps.braking_events) > c.gps_seconds + 1e-8) return false;
  }
  const required: string[] = [];
  if (c.trip_seconds < 60) required.push("trip_too_short");
  if (c.distance_km < 0.5) required.push("distance_too_short");
  if (c.gps_fraction < 0.8) required.push("gps_coverage_low");
  if (c.motion_fraction === null || c.motion_fraction < 0.8) required.push("motion_coverage_low");
  if (c.road_limit_fraction === null || c.road_limit_fraction < 0.8) required.push("road_limit_coverage_low");
  if (d.gps_smoothness === undefined && (!required.every(reason => d.reasons.includes(reason)) ||
    d.reasons.some((reason: unknown) => typeof reason !== "string" || (!required.includes(reason) && reason !== "motion_preparation_required")))) return false;
  let acceleration = 0, braking = 0, speeding = 0;
  const seen = new Set<string>();
  for (const event of d.events) {
    if (!object(event) || !timestamp(event.start_time) || !timestamp(event.end_time) || Date.parse(event.end_time) < Date.parse(event.start_time)) return false;
    const key = `${event.type}:${event.start_time}:${event.end_time}`;
    if (seen.has(key)) return false;
    seen.add(key);
    if (event.position !== null && (!object(event.position) || !Number.isFinite(event.position.latitude) || Math.abs(event.position.latitude) > 90 ||
      !Number.isFinite(event.position.longitude) || Math.abs(event.position.longitude) > 180)) return false;
    if (event.type === "speeding") {
      if (event.source !== "tomtom" || typeof event.road_id !== "string" || !event.road_id || !nonnegative(event.limit_kph) || event.limit_kph === 0 ||
        !nonnegative(event.peak_speed_kph) || event.peak_speed_kph <= event.limit_kph + 5 || !nonnegative(event.speeding_seconds) || event.speeding_seconds < 5 ||
        event.speeding_seconds > (Date.parse(event.end_time) - Date.parse(event.start_time)) / 1000 + 1e-8 || !event.position) return false;
      speeding += event.speeding_seconds;
    } else if (d.gps_smoothness === undefined && (event.type === "harsh_acceleration" || event.type === "harsh_braking")) {
      if ((Date.parse(event.end_time) - Date.parse(event.start_time)) / 1000 < 0.5 ||
        !["confirmed", "uncertain"].includes(event.evidence) || !Array.isArray(event.reasons) ||
        event.reasons.some((reason: unknown) => !["unverified_motion", "insufficient_gps", "conflicting_gps"].includes(String(reason))) ||
        !Number.isFinite(event.peak_forward_mps2) || (event.type === "harsh_acceleration" ? event.peak_forward_mps2 < 3 : event.peak_forward_mps2 > -3.5) ||
        (event.evidence === "confirmed" ? event.reasons.length !== 0 : event.reasons.length === 0)) return false;
      if (event.evidence === "confirmed") { if (event.type === "harsh_acceleration") acceleration++; else braking++; }
    } else return false;
  }
  if (speeding > c.known_limit_seconds + 1e-8) return false;
  const formula = gpsDriving
    ? gpsDrivingFormula(c.distance_km, d.gps_smoothness.acceleration_events, d.gps_smoothness.braking_events, speeding)
    : scoreFormula(c.distance_km, d.gps_smoothness?.acceleration_events ?? acceleration, d.gps_smoothness?.braking_events ?? braking, speeding);
  if (!Object.entries(formula.deductions).every(([key, expected]) => nonnegative(d.deductions[key]) && close(d.deductions[key], expected))) return false;
  if (d.status === "sufficient" ? d.reasons.length !== 0 || value.value !== formula.value : d.reasons.length === 0 || value.value !== null) return false;
  return Buffer.byteLength(JSON.stringify(value)) <= 2 * 1024 * 1024;
}
