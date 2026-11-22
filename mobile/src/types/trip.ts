// A completed trip, in the same shape the backend's GET /trips and GET /trips/:tripId return it.
export type CompletedTrip = {
  trip_id: string;
  // The phone's own ID for the trip, used to match it to the copy saved on the
  // phone. null for trips saved without one; missing from older backends.
  client_trip_id?: string | null;
  start_time: string; // ISO date-time, e.g. "2026-11-04T08:15:00Z"
  end_time: string; // ISO date-time; always set for completed trips
  scoring_status: string;
  location_readings?: GpsReading[];
};

export type GpsReading = {
  recorded_at: string;
  latitude: number;
  longitude: number;
  speed_mps?: number | null;
};

export type DrivingScore = {
  trip_id: string;
  value: number;
  source: 'mock' | 'external';
  scored_at: string;
};

export type TripScore = {
  trip_id: string;
  scoring_status: 'pending' | 'processing' | 'completed' | 'failed';
  score: DrivingScore | null;
  failure_code?: string;
};
