import type { GpsReading, MotionReading } from "./trip";

export type UploadMetadata = {
  timing_conflicts?: { gps_readings: number; motion_readings: number };
  requested_motion_hz: number;
  motion_unit: "g";
  recording_mode: "foreground" | "background" | "mixed";
  motion_sensor_available_at_start: boolean;
  motion_gaps: Array<{
    start_time: string;
    end_time: string;
    reason: "background_suspended" | "sensor_unavailable" | "unknown";
  }>;
};

export type CreateTripUpload = {
  client_trip_id: string;
  start_time: string;
  end_time: string;
  schema_version: 1;
  expected_gps_count: number;
  expected_motion_count: number;
  metadata: UploadMetadata;
};

export type TripChunk = {
  readings: Array<GpsReading & { accuracy_m: number | null }>;
  motion_readings: MotionReading[];
};

export type FinalizeTripUpload = {
  chunk_count: number;
  gps_count: number;
  motion_count: number;
};

export type UploadOutcome = {
  outcome: "created" | "existing" | "ok" | "not_found" | "conflict" | "invalid";
  upload_id?: string;
  client_trip_id?: string;
  status?: "uploading" | "finalized";
  trip_id?: string | null;
  received_sequences?: number[];
  received_gps_count?: number;
  received_motion_count?: number;
  scoring_status?: string;
};
