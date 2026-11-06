// A completed trip, in the same shape the backend's GET /trips and GET /trips/:tripId return it.
export type CompletedTrip = {
  trip_id: string;
  start_time: string; // ISO date-time, e.g. "2026-11-04T08:15:00Z"
  end_time: string; // ISO date-time; always set for completed trips
  scoring_status: string;
};
