import type { GpsReading } from "../types/trip";
import { timestamp } from "../validation/trip-upload-validation";

export type UnknownLimitReason = "disabled" | "poor_gps" | "insufficient_path" | "unmatched" |
  "uncertain_match" | "missing_limit" | "invalid_response" | "timeout" | "rate_limited" |
  "unavailable" | "request_budget";
export type RoadLimit = {
  recorded_at: string;
  source: "tomtom";
  fetched_at: string;
} & ({ status: "known"; limit_kph: number; road_id: string; confidence: number } |
  { status: "unknown"; reason: UnknownLimitReason });
export interface SpeedLimitProvider {
  lookup(readings: GpsReading[]): Promise<RoadLimit[]>;
}

export function normalizeGps(readings: GpsReading[]): GpsReading[] {
  if (readings.length > 10000) throw new Error("Too many GPS readings.");
  const rows = readings.map(row => {
    const recorded = timestamp(row.recorded_at);
    if (!recorded || !Number.isFinite(row.latitude) || Math.abs(row.latitude) > 90 ||
      !Number.isFinite(row.longitude) || Math.abs(row.longitude) > 180 ||
      (row.speed_mps != null && (!Number.isFinite(row.speed_mps) || row.speed_mps < 0)) ||
      (row.accuracy_m != null && (!Number.isFinite(row.accuracy_m) || row.accuracy_m < 0))) {
      throw new Error("Invalid GPS input.");
    }
    return { recorded_at: recorded, latitude: row.latitude, longitude: row.longitude,
      speed_mps: row.speed_mps ?? null, accuracy_m: row.accuracy_m ?? null };
  }).sort((a, b) => a.recorded_at.localeCompare(b.recorded_at));
  return rows.filter((row, index) => {
    if (!index || row.recorded_at !== rows[index - 1].recorded_at) return true;
    if (JSON.stringify(row) !== JSON.stringify(rows[index - 1])) throw new Error("Conflicting GPS timestamps.");
    return false;
  });
}

export function distanceMetres(a: Pick<GpsReading, "latitude" | "longitude">,
  b: Pick<GpsReading, "latitude" | "longitude">): number {
  const radians = Math.PI / 180;
  const lat = (b.latitude - a.latitude) * radians;
  const lon = (b.longitude - a.longitude) * radians;
  const h = Math.sin(lat / 2) ** 2 + Math.cos(a.latitude * radians) * Math.cos(b.latitude * radians) * Math.sin(lon / 2) ** 2;
  return 6371000 * 2 * Math.asin(Math.sqrt(Math.min(1, h)));
}

export const usableGps = (row: GpsReading) => row.accuracy_m != null && row.accuracy_m <= 30;
export const unknownLimit = (row: GpsReading, fetched: string, reason: UnknownLimitReason): RoadLimit =>
  ({ recorded_at: row.recorded_at, source: "tomtom", fetched_at: fetched, status: "unknown", reason });
