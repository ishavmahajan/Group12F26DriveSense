import type { DrivingEvent } from "../scoring/driving-event-detector";
import type { SpeedingEvent } from "../scoring/speeding-detector";

export type AssessmentReason = "trip_too_short" | "distance_too_short" | "gps_coverage_low" |
  "motion_coverage_low" | "road_limit_coverage_low" | "motion_preparation_required";
export type RuleBasedDetails = {
  engine_version: "drivesense-v1";
  rule_version: "rules-v1-proposed" | "rules-v2-gps-fallback" | "rules-v3-gps-70" | "rules-v4-gps-speeding";
  gps_smoothness?: { acceleration_events: number; braking_events: number };
  status: "sufficient" | "insufficient_data";
  reasons: AssessmentReason[];
  deductions: { acceleration: number; braking: number; speeding: number; total: number };
  coverage: { trip_seconds: number; distance_km: number; gps_seconds: number; moving_seconds: number;
    motion_seconds: number; known_limit_seconds: number; gps_fraction: number; road_limit_moving_seconds?: number;
    motion_fraction: number | null; road_limit_fraction: number | null };
  events: Array<DrivingEvent | SpeedingEvent>;
};
export type RuleBasedScore = {
  trip_id: string; source: "rule_based"; value: number | null; scored_at: string;
  details: RuleBasedDetails;
};
