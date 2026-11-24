import type { ScoringFailureCode } from "./scoring";

export type CompletedTrip = {
  trip_id: string;
  // The app's own ID for the trip (null for trips saved without one)
  client_trip_id: string | null;
  start_time: string;
  end_time: string;
  scoring_status: string;
  location_readings?: Pick<GpsReading, "latitude" | "longitude">[];
  scoring_failure_code?: ScoringFailureCode | null;
};

export type GpsReading = {
  recorded_at: string;
  latitude: number;
  longitude: number;
  speed_mps?: number | null;
  accuracy_m?: number | null;
};

export type MotionReading = {
  recorded_at: string;
  accel_x: number;
  accel_y: number;
  accel_z: number;
  unit: string;
};

export type SaveTripInput = {
  start_time: string;
  end_time: string;
  readings: GpsReading[];
  motion_readings: MotionReading[];
  client_trip_id: string | null;
};

