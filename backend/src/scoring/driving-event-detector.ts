import type { GpsReading } from "../types/trip";
import { timestamp } from "../validation/trip-upload-validation";

/** Prepared sensor values, never raw phone X/Y/Z or vector magnitude. */
export type ForwardAcceleration = {
  recorded_at: string;
  forward_mps2: number;
  gravity_removed: boolean;
  direction_verified: boolean;
};

export type DrivingEvent = {
  type: "harsh_acceleration" | "harsh_braking";
  start_time: string;
  end_time: string;
  peak_forward_mps2: number;
  evidence: "confirmed" | "uncertain";
  reasons: Array<"unverified_motion" | "insufficient_gps" | "conflicting_gps">;
  position: { latitude: number; longitude: number } | null;
};

export const PROPOSED_EVENT_RULES = Object.freeze({
  acceleration_mps2: 3,
  braking_mps2: 3.5,
  minimum_duration_ms: 500,
  smoothing_ms: 500,
  release_ms: 1000,
  merge_gap_ms: 2000,
  motion_gap_ms: 1000,
  gps_gap_ms: 5000,
  maximum_accuracy_m: 30,
});

type Rules = typeof PROPOSED_EVENT_RULES;
type Sample = { time: number; value: number; verified: boolean };
type Candidate = {
  start: number; end: number; peak: number; verified: boolean; segment: number;
};

function time(value: string): number {
  const normalized = timestamp(value);
  if (!normalized) throw new Error("Invalid event input timestamp.");
  return Date.parse(normalized);
}

function ordered<T extends { time: number }>(rows: T[]): T[] {
  const sorted = rows.sort((a, b) => a.time - b.time);
  return sorted.filter((row, index) => {
    if (!index || row.time !== sorted[index - 1].time) return true;
    if (JSON.stringify(row) !== JSON.stringify(sorted[index - 1])) {
      throw new Error("Conflicting readings at the same timestamp.");
    }
    return false;
  });
}

/** A trailing, time-weighted average; require a full window of observed data. */
function smooth(rows: Sample[], window: number): Sample[] {
  const result: Sample[] = [];
  let first = 0;
  for (let i = 1; i < rows.length; i += 1) {
    const start = rows[i].time - window;
    if (start < rows[0].time) continue;
    while (rows[first + 1].time <= start) first += 1;
    let area = 0;
    let verified = rows[i].verified;
    for (let j = first; j < i; j += 1) {
      const duration = rows[j + 1].time - Math.max(start, rows[j].time);
      area += rows[j].value * duration;
      verified = verified && rows[j].verified;
    }
    result.push({ time: rows[i].time, value: area / window, verified });
  }
  return result;
}

function candidates(rows: Sample[], direction: 1 | -1, rules: Rules, segment: number): Candidate[] {
  const threshold = direction === 1 ? rules.acceleration_mps2 : rules.braking_mps2;
  const result: Candidate[] = [];
  let active: Candidate | null = null;
  let release: number | null = null;
  let qualifyingStart: number | null = null;
  let qualified = false;
  const finish = () => {
    if (active && qualified) result.push(active);
    active = null;
    release = null;
    qualifyingStart = null;
    qualified = false;
  };
  for (const row of rows) {
    if (release !== null && row.time - release >= rules.release_ms) finish();
    if (direction * row.value >= threshold) {
      if (!active) active = { start: row.time, end: row.time, peak: row.value, verified: true, segment };
      if (qualifyingStart === null) qualifyingStart = row.time;
      qualified ||= row.time - qualifyingStart >= rules.minimum_duration_ms;
      active.end = row.time;
      if (direction * row.value > direction * active.peak) active.peak = row.value;
      active.verified &&= row.verified;
      release = null;
    } else {
      qualifyingStart = null;
      if (active) {
        release ??= row.time;
        active.verified &&= row.verified;
      }
    }
  }
  finish();
  return result;
}

export function detectDrivingEvents(input: {
  start_time: string;
  end_time: string;
  prepared_motion: ForwardAcceleration[];
  readings: GpsReading[];
  motion_gaps?: Array<{ start_time: string; end_time: string }>;
}, overrides: Partial<Rules> = {}): { rule_version: string; preparation_required: boolean; events: DrivingEvent[] } {
  const rules = { ...PROPOSED_EVENT_RULES, ...overrides };
  if (Object.values(rules).some(value => !Number.isFinite(value) || value <= 0)) {
    throw new Error("Event rules must be finite and positive.");
  }
  const start = time(input.start_time);
  const end = time(input.end_time);
  if (end <= start) throw new Error("Trip duration must be positive.");
  const withinTrip = (value: number) => {
    if (value < start || value > end) throw new Error("Event input is outside the trip.");
    return value;
  };
  const gaps = (input.motion_gaps ?? []).map(gap => {
    const from = withinTrip(time(gap.start_time));
    const to = withinTrip(time(gap.end_time));
    if (to <= from) throw new Error("Invalid motion gap.");
    return { from, to };
  }).sort((a, b) => a.from - b.from);
  const motion = ordered(input.prepared_motion.map(row => {
    if (!Number.isFinite(row.forward_mps2) || typeof row.gravity_removed !== "boolean" || typeof row.direction_verified !== "boolean") {
      throw new Error("Invalid prepared motion reading.");
    }
    return { time: withinTrip(time(row.recorded_at)), value: row.forward_mps2,
      verified: row.gravity_removed && row.direction_verified };
  }));
  const gps = ordered(input.readings.map(row => {
    if (!Number.isFinite(row.latitude) || Math.abs(row.latitude) > 90 || !Number.isFinite(row.longitude) || Math.abs(row.longitude) > 180 ||
      (row.speed_mps != null && (!Number.isFinite(row.speed_mps) || row.speed_mps < 0)) ||
      (row.accuracy_m != null && (!Number.isFinite(row.accuracy_m) || row.accuracy_m < 0))) {
      throw new Error("Invalid GPS reading.");
    }
    return { time: withinTrip(time(row.recorded_at)), latitude: row.latitude, longitude: row.longitude,
      speed: row.speed_mps ?? null, accuracy: row.accuracy_m ?? null };
  }));
  const segments: Sample[][] = [];
  let segment: Sample[] = [];
  for (const row of motion) {
    const previous = segment.at(-1);
    const inGap = gaps.some(gap => row.time >= gap.from && row.time <= gap.to);
    const crossesGap = previous && gaps.some(gap => gap.from <= row.time && gap.to >= previous.time);
    if (inGap || crossesGap || (previous && row.time - previous.time > rules.motion_gap_ms)) {
      if (segment.length) segments.push(segment);
      segment = [];
    }
    if (!inGap) segment.push(row);
  }
  if (segment.length) segments.push(segment);
  const events: DrivingEvent[] = [];
  for (const direction of [1, -1] as const) {
    const found = segments.flatMap((rows, index) => candidates(smooth(rows, rules.smoothing_ms), direction, rules, index));
    const merged: Candidate[] = [];
    for (const row of found) {
      const previous = merged.at(-1);
      if (previous && previous.segment === row.segment && row.start - previous.end < rules.merge_gap_ms) {
        previous.end = row.end;
        previous.verified &&= row.verified;
        if (direction * row.peak > direction * previous.peak) previous.peak = row.peak;
      } else merged.push({ ...row });
    }
    for (const event of merged) {
      const reasons: DrivingEvent["reasons"] = [];
      if (!event.verified || motion.some(row => row.time >= event.start && row.time <= event.end && !row.verified)) reasons.push("unverified_motion");
      let before = -1;
      for (let index = 0; index < gps.length && gps[index].time <= event.start; index += 1) before = index;
      const after = gps.findIndex(row => row.time >= event.end);
      const surrounding = before >= 0 && after > before ? gps.slice(before, after + 1) : [];
      const usable = surrounding.length >= 2 && event.start - surrounding[0].time <= rules.gps_gap_ms &&
        surrounding.at(-1)!.time - event.end <= rules.gps_gap_ms &&
        surrounding.every((row, index) => row.speed !== null && row.accuracy !== null && row.accuracy <= rules.maximum_accuracy_m &&
          (!index || row.time - surrounding[index - 1].time <= rules.gps_gap_ms));
      if (!usable) reasons.push("insufficient_gps");
      else if (direction * (surrounding.at(-1)!.speed! - surrounding[0].speed!) <= 0) reasons.push("conflicting_gps");
      const position = gps[before];
      events.push({ type: direction === 1 ? "harsh_acceleration" : "harsh_braking",
        start_time: new Date(event.start).toISOString(), end_time: new Date(event.end).toISOString(),
        peak_forward_mps2: event.peak, evidence: reasons.length ? "uncertain" : "confirmed", reasons,
        position: position && event.start - position.time <= rules.gps_gap_ms && position.accuracy !== null && position.accuracy <= rules.maximum_accuracy_m
          ? { latitude: position.latitude, longitude: position.longitude } : null });
    }
  }
  events.sort((a, b) => a.start_time.localeCompare(b.start_time) || a.type.localeCompare(b.type));
  return { rule_version: "rules-v1-proposed", preparation_required: !motion.length || motion.some(row => !row.verified), events };
}
