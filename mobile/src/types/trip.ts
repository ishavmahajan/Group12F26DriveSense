// A completed trip, in the same shape the backend's GET /trips and GET /trips/:tripId return it.
export type CompletedTrip = {
  trip_id: string;
  // The phone's own ID for the trip, used to match it to the copy saved on the
  // phone. null for trips saved without one; missing from older backends.
  client_trip_id?: string | null;
  start_time: string; // ISO date-time, e.g. "2026-11-04T08:15:00Z"
  end_time: string; // ISO date-time; always set for completed trips
  scoring_status: string;
  // Only sent with trip details (GET /trips/:tripId), for the route map
  location_readings?: GpsReading[];
};

// A saved GPS point, returned with trip details for the route map
export type GpsReading = {
  recorded_at: string;
  latitude: number;
  longitude: number;
  speed_mps?: number | null;
};
