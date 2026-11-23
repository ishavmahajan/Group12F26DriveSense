export type MotionGap = {
  start_time: string;
  end_time: string;
  reason: 'background_suspended' | 'sensor_unavailable' | 'unknown';
};
export type UploadMetadata = {
  timing_conflicts?: { gps_readings: number; motion_readings: number };
  requested_motion_hz: number;
  motion_unit: 'g';
  recording_mode: 'foreground' | 'background' | 'mixed';
  motion_sensor_available_at_start: boolean;
  motion_gaps: MotionGap[];
};
