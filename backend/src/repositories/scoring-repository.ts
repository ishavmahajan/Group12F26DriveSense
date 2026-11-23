import type { SupabaseClient } from "@supabase/supabase-js";
import type { DrivingScore, ScoringInput } from "../types/scoring";
import type { GpsReading, MotionReading } from "../types/trip";

export type DatabaseResult<T> = {
  data: T | null;
  error: { message: string } | null;
};

export type ScoringRepository = {
  findInput(
    driverId: string,
    tripId: string,
  ): Promise<DatabaseResult<ScoringInput>>;

  findScore(
    driverId: string,
    tripId: string,
  ): Promise<DatabaseResult<DrivingScore>>;

  saveScore(
    driverId: string,
    score: DrivingScore,
  ): Promise<DatabaseResult<string>>;
};

export function createScoringRepository(
  client: SupabaseClient,
): ScoringRepository {
  async function loadReadings<T>(
    table: "location_readings" | "motion_readings",
    columns: string,
    tripId: string,
  ): Promise<DatabaseResult<T[]>> {
    const readings: T[] = [];
    let offset = 0;

    while (true) {
      const { data, error, count } = await client
        .from(table)
        .select(columns, { count: "exact" })
        .eq("trip_id", tripId)
        .order("recorded_at", { ascending: true })
        .order("reading_id", { ascending: true })
        .range(offset, offset + 999)
        .returns<T[]>();

      if (error) {
        return { data: null, error };
      }

      if (!data || count === null) {
        return {
          data: null,
          error: { message: "Could not load all trip readings." },
        };
      }

      if (count > (table === "motion_readings" ? 80000 : 10000)) {
        return {
          data: null,
          error: { message: "Too many readings for scoring." },
        };
      }

      readings.push(...data);

      if (readings.length >= count) {
        return { data: readings, error: null };
      }

      if (data.length === 0) {
        return {
          data: null,
          error: { message: "Trip readings were incomplete." },
        };
      }

      offset += data.length;
    }
  }

  return {
    async findInput(driverId, tripId) {
      const { data: trip, error } = await client
        .from("trips")
        .select("trip_id, start_time, end_time, upload_metadata")
        .eq("trip_id", tripId)
        .eq("driver_id", driverId)
        .not("end_time", "is", null)
        .maybeSingle();

      if (error || !trip) {
        return { data: null, error };
      }

      const [gps, motion] = await Promise.all([
        loadReadings<GpsReading>(
          "location_readings",
          "recorded_at, latitude, longitude, speed_mps, accuracy_m",
          tripId,
        ),
        loadReadings<MotionReading>(
          "motion_readings",
          "recorded_at, accel_x, accel_y, accel_z, unit",
          tripId,
        ),
      ]);

      if (gps.error || motion.error) {
        return {
          data: null,
          error: gps.error ?? motion.error,
        };
      }

      return {
        data: {
          trip_id: trip.trip_id,
          start_time: trip.start_time,
          end_time: trip.end_time,
          readings: gps.data ?? [],
          motion_readings: motion.data ?? [],
          upload_metadata: trip.upload_metadata,
        },
        error: null,
      };
    },

        async findScore(driverId, tripId) {
      const { data, error } = await client
        .from("driving_scores")
        .select(
          "trip_id, value, source, scored_at, details, trips!inner(driver_id)",
        )
        .eq("trip_id", tripId)
        .eq("trips.driver_id", driverId)
        .maybeSingle<DrivingScore>();

      if (error || !data) {
        return { data: null, error };
      }

      if (data.source === "rule_based") return { data: {
        trip_id: data.trip_id, value: data.value, source: data.source, scored_at: data.scored_at, details: data.details,
      }, error: null };
      return { data: { trip_id: data.trip_id, value: data.value, source: data.source, scored_at: data.scored_at }, error: null };
    },

    async saveScore(driverId, score) {
      if (score.source === "rule_based") throw new Error("Rule-based results require attempt-owned completion.");
      return client.rpc("save_driving_score", {
        p_driver_id: driverId,
        p_trip_id: score.trip_id,
        p_value: score.value,
        p_source: score.source,
        p_scored_at: score.scored_at,
      });
    },
  };
}
