import { assessGpsSpeed } from "./gps-speed-assessment";
import type { ScoringAdapter, ScoringInput } from "../types/scoring";
import type { AssessmentReason, RuleBasedScore } from "../types/rule-based-score";
import { detectDrivingEvents, type ForwardAcceleration } from "./driving-event-detector";
import { distanceMetres, normalizeGps, usableGps, type SpeedLimitProvider } from "./road-speed-limits";
import { assessSpeeding } from "./speeding-detector";

export const GPS_DRIVING_RULE_VERSION = "rules-v4-gps-speeding";

export function scoreFormula(distanceKm: number, acceleration: number, braking: number, speedingSeconds: number) {
  if (![distanceKm, acceleration, braking, speedingSeconds].every(value => Number.isFinite(value) && value >= 0) ||
    !Number.isInteger(acceleration) || !Number.isInteger(braking)) throw new Error("Invalid score metrics.");
  const deductions = { acceleration: 2 * acceleration, braking: 3 * braking, speeding: speedingSeconds / 10,
    total: 2 * acceleration + 3 * braking + speedingSeconds / 10 };
  if (!Number.isFinite(deductions.total)) throw new Error("Invalid score metrics.");
  return { value: Math.round(Math.max(0, Math.min(100, 100 - deductions.total / Math.max(1, distanceKm)))), deductions };
}

export function gpsDrivingFormula(distanceKm: number, acceleration: number, braking: number, speedingSeconds: number) {
  const combined = scoreFormula(distanceKm, acceleration, braking, speedingSeconds);
  if (speedingSeconds === 0) return combined;
  const smoothness = scoreFormula(distanceKm, acceleration, braking, 0).value;
  return { ...combined, value: Math.min(combined.value, Math.max(0, smoothness - 1)) };
}

type Interval = [number, number];
function overlapSeconds(left: Interval[], right: Interval[]): number {
  let i = 0, j = 0, total = 0;
  while (i < left.length && j < right.length) {
    total += Math.max(0, Math.min(left[i][1], right[j][1]) - Math.max(left[i][0], right[j][0]));
    if (left[i][1] < right[j][1]) i++; else j++;
  }
  return total / 1000;
}

/** Trusted backend preparation only; HTTP bodies never supply prepared evidence. */
export function createRuleBasedScoringAdapter(provider: SpeedLimitProvider, options: {
  prepareMotion?: (trip: ScoringInput) => Promise<ForwardAcceleration[]>;
  now?: () => number;
  gpsFallback?: boolean;
} = {}): ScoringAdapter {
  const now = options.now ?? Date.now;
  return { async score(trip): Promise<RuleBasedScore> {
    const start = Date.parse(trip.start_time), end = Date.parse(trip.end_time);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || end - start > 7200000 ||
      trip.motion_readings.length > 80000) throw new Error("Invalid saved scoring input.");
    const gps = normalizeGps(trip.readings);
    for (let i = 1; i < gps.length; i++) {
      const seconds = (Date.parse(gps[i].recorded_at) - Date.parse(gps[i - 1].recorded_at)) / 1000;
      if ((seconds > 0 && seconds <= 5 && distanceMetres(gps[i - 1], gps[i]) > 80 * seconds) ||
        (gps[i].speed_mps != null && gps[i].speed_mps! > 80)) gps[i].accuracy_m = null;
    }
    if (gps[0]?.speed_mps != null && gps[0].speed_mps > 80) gps[0].accuracy_m = null;
    // No gravity/orientation evidence is persisted yet. Default preparation is empty.
    const prepared = options.prepareMotion ? await options.prepareMotion(trip) : [];
    if (prepared.length > 80000) throw new Error("Too many prepared motion readings.");
    const gaps = trip.upload_metadata?.motion_gaps ?? [];
    const detected = detectDrivingEvents({ start_time: trip.start_time, end_time: trip.end_time,
      prepared_motion: prepared, readings: gps, motion_gaps: gaps });
    const speeding = await assessSpeeding({ ...trip, readings: gps }, provider, now);
    const driving: Interval[] = [];
    let gpsSeconds = 0, distanceKm = 0;
    for (let i = 1; i < gps.length; i++) {
      const before = gps[i - 1], row = gps[i];
      const a = Date.parse(before.recorded_at), b = Date.parse(row.recorded_at), seconds = (b - a) / 1000;
      const metres = distanceMetres(before, row);
      if (seconds <= 5 && usableGps(before) && usableGps(row) && before.speed_mps != null && row.speed_mps != null &&
        metres <= 80 * seconds) {
        gpsSeconds += seconds;
        distanceKm += metres / 1000;
        if (before.speed_mps > 0 && row.speed_mps > 0) driving.push([a, b]);
      }
    }
    const motion = [...prepared].sort((a, b) => Date.parse(a.recorded_at) - Date.parse(b.recorded_at));
    const intervals: Interval[] = [];
    for (let i = 1; i < motion.length; i++) {
      const before = motion[i - 1], row = motion[i];
      const a = Date.parse(before.recorded_at), b = Date.parse(row.recorded_at);
      if (a < b && b - a <= 1000 && before.gravity_removed && before.direction_verified && row.gravity_removed && row.direction_verified &&
        !gaps.some(gap => Date.parse(gap.start_time) <= b && Date.parse(gap.end_time) >= a)) intervals.push([a, b]);
    }
    const movingSeconds = driving.reduce((sum, [a, b]) => sum + (b - a) / 1000, 0);
    const motionSeconds = overlapSeconds(intervals, driving);
    const coverage = { trip_seconds: (end - start) / 1000, distance_km: distanceKm,
      gps_seconds: gpsSeconds, moving_seconds: movingSeconds, motion_seconds: motionSeconds,
      known_limit_seconds: speeding.coverage.known_moving_limit_seconds,
      gps_fraction: gpsSeconds / ((end - start) / 1000),
      motion_fraction: movingSeconds ? motionSeconds / movingSeconds : null,
      road_limit_fraction: speeding.coverage.known_moving_limit_fraction };
    const reasons: AssessmentReason[] = [];
    if (coverage.trip_seconds < 60) reasons.push("trip_too_short");
    if (distanceKm < 0.5) reasons.push("distance_too_short");
    if (coverage.gps_fraction < 0.8) reasons.push("gps_coverage_low");
    if (coverage.motion_fraction === null || coverage.motion_fraction < 0.8) reasons.push("motion_coverage_low");
    if (coverage.road_limit_fraction === null || coverage.road_limit_fraction < 0.8) reasons.push("road_limit_coverage_low");
    if (!prepared.some(row => row.gravity_removed && row.direction_verified)) reasons.push("motion_preparation_required");
    if (options.gpsFallback && reasons.length) {
      const result = assessGpsSpeed(gps, trip.start_time, trip.end_time);
      if (result.value !== null) {
        const speedingSeconds = speeding.events.reduce((sum, event) => sum + event.speeding_seconds, 0);
        const { value, deductions } = gpsDrivingFormula(result.distanceKm, result.accelerationEvents, result.brakingEvents, speedingSeconds);
        return { trip_id: trip.trip_id, source: "rule_based", value,
          scored_at: new Date(now()).toISOString(), details: {
            engine_version: "drivesense-v1", rule_version: GPS_DRIVING_RULE_VERSION, status: "sufficient",
            reasons: [], deductions, events: speeding.events,
            gps_smoothness: { acceleration_events: result.accelerationEvents, braking_events: result.brakingEvents },
            coverage: { ...coverage, distance_km: result.distanceKm, gps_seconds: result.coverage * coverage.trip_seconds,
              gps_fraction: result.coverage, moving_seconds: result.movingSeconds,
              motion_seconds: 0, motion_fraction: 0,
              road_limit_moving_seconds: speeding.coverage.moving_gps_seconds },
          } };
      }
    }
    const confirmed = detected.events.filter(event => event.evidence === "confirmed");
    const formula = scoreFormula(distanceKm, confirmed.filter(event => event.type === "harsh_acceleration").length,
      confirmed.filter(event => event.type === "harsh_braking").length,
      speeding.events.reduce((sum, event) => sum + event.speeding_seconds, 0));
    return { trip_id: trip.trip_id, source: "rule_based", value: reasons.length ? null : formula.value,
      scored_at: new Date(now()).toISOString(), details: { engine_version: "drivesense-v1", rule_version: options.gpsFallback ? GPS_DRIVING_RULE_VERSION : "rules-v1-proposed",
        status: reasons.length ? "insufficient_data" : "sufficient", reasons, deductions: formula.deductions, coverage,
        events: [...detected.events, ...speeding.events].sort((a, b) => a.start_time.localeCompare(b.start_time) || a.type.localeCompare(b.type)) } };
  } };
}
