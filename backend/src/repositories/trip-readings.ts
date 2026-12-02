import type { SupabaseClient } from "@supabase/supabase-js";

export async function loadTripReadings<T>(
  client: SupabaseClient,
  table: "location_readings" | "motion_readings",
  columns: string,
  tripId: string,
): Promise<{ data: T[] | null; error: { message: string } | null }> {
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
