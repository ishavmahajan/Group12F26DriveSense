import type { SupabaseClient } from "@supabase/supabase-js";
import type { CompletedTrip, GpsReading, SaveTripInput } from "../types/trip";
import { loadTripReadings } from "./trip-readings";

type DatabaseResult<T> = {
  data: T | null;
  error: { message: string; code?: string } | null;
};

export type TripRepository = {
  listCompleted(driverId: string): Promise<DatabaseResult<CompletedTrip[]>>;
  findCompleted(driverId: string, tripId: string, includeReadings?: boolean): Promise<DatabaseResult<CompletedTrip>>;
  save(driverId: string, trip: SaveTripInput): Promise<DatabaseResult<string>>;
};

// client_trip_id lets the app match its locally saved trips to saved ones
const COMPLETED_TRIP_COLUMNS =
  "trip_id, client_trip_id, start_time, end_time, scoring_status, scoring_failure_code";

export function createTripRepository(client: SupabaseClient): TripRepository {
  return {
    async listCompleted(driverId) {
      return client
        .from("trips")
        .select(COMPLETED_TRIP_COLUMNS)
        .eq("driver_id", driverId)
        .not("end_time", "is", null)
        .order("start_time", { ascending: false });
    },

    async findCompleted(driverId, tripId, includeReadings = true) {
      const { data: trip, error } = await client
        .from("trips")
        .select(COMPLETED_TRIP_COLUMNS)
        .eq("trip_id", tripId)
        .eq("driver_id", driverId)
        .not("end_time", "is", null)
        .maybeSingle<CompletedTrip>();
      if (error || !trip) return { data: null, error };
      if (!includeReadings) return { data: trip, error: null };

      const readings = await loadTripReadings<GpsReading>(client, "location_readings",
        "recorded_at, latitude, longitude, speed_mps", trip.trip_id);
      if (readings.error) return { data: null, error: readings.error };
      return { data: { ...trip, location_readings: readings.data ?? [] }, error: null };
    },

    async save(driverId, trip) {
      return client.rpc("save_trip_idempotent", {
        p_driver_id: driverId,
        p_client_trip_id: trip.client_trip_id,
        p_start_time: trip.start_time,
        p_end_time: trip.end_time,
        p_readings: trip.readings,
        p_motion_readings: trip.motion_readings,
      });
    },
  };
}

