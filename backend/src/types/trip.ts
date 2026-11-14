export type CompletedTrip = {
  trip_id: string;
  start_time: string;
  end_time: string;
  scoring_status: string;
};

export type GpsReading = {
  recorded_at: string;
  latitude: number;
  longitude: number;
  speed_mps?: number | null;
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
