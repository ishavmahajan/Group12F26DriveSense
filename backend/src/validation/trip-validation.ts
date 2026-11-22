import type { GpsReading, MotionReading, SaveTripInput } from "../types/trip";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type TripValidationResult =
  | { ok: true; trip: SaveTripInput }
  | { ok: false; error: string };

export function isTripId(value: string): boolean {
  return UUID_PATTERN.test(value);
}

export function validateTripPayload(body: unknown, maxMotionReadings = 10000): TripValidationResult {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, error: "A trip object is required." };
  }

  const {
    start_time,
    end_time,
    readings,
    motion_readings = [],
    client_trip_id = null,
  } = body as Record<string, unknown>;

  if (
    client_trip_id !== null &&
    (typeof client_trip_id !== "string" || !isTripId(client_trip_id))
  ) {
    return { ok: false, error: "Client trip ID must be a UUID." };
  }

  if (typeof start_time !== "string" || typeof end_time !== "string") {
    return { ok: false, error: "Start and end times are required." };
  }

  const start = Date.parse(start_time);
  const end = Date.parse(end_time);

  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) {
    return { ok: false, error: "Trip times are invalid." };
  }

  if (!Array.isArray(readings) || readings.length > 10000) {
    return { ok: false, error: "Readings must be an array with at most 10000 entries." };
  }

  const validReadings = readings.every((value: unknown) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return false;
    }

    const { recorded_at, latitude, longitude, speed_mps } =
      value as Record<string, unknown>;

    if (typeof recorded_at !== "string") {
      return false;
    }

    const recorded = Date.parse(recorded_at);

    return (
      Number.isFinite(recorded) &&
      recorded >= start &&
      recorded <= end &&
      typeof latitude === "number" &&
      Number.isFinite(latitude) &&
      latitude >= -90 &&
      latitude <= 90 &&
      typeof longitude === "number" &&
      Number.isFinite(longitude) &&
      longitude >= -180 &&
      longitude <= 180 &&
      (speed_mps == null ||
        (typeof speed_mps === "number" &&
          Number.isFinite(speed_mps) &&
          speed_mps >= 0))
    );
  });

  if (!validReadings) {
    return { ok: false, error: "One or more GPS readings are invalid." };
  }

  if (!Array.isArray(motion_readings) || motion_readings.length > maxMotionReadings) {
    return { ok: false, error: `Motion readings must be an array with at most ${maxMotionReadings} entries.` };
  }

  const validMotionReadings = motion_readings.every((value: unknown) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return false;
    }

    const { recorded_at, accel_x, accel_y, accel_z, unit } =
      value as Record<string, unknown>;

    if (typeof recorded_at !== "string") {
      return false;
    }

    const recorded = Date.parse(recorded_at);

    return (
      Number.isFinite(recorded) &&
      recorded >= start &&
      recorded <= end &&
      typeof accel_x === "number" &&
      Number.isFinite(accel_x) &&
      typeof accel_y === "number" &&
      Number.isFinite(accel_y) &&
      typeof accel_z === "number" &&
      Number.isFinite(accel_z) &&
      typeof unit === "string" &&
      unit.trim().length > 0
    );
  });

  if (!validMotionReadings) {
    return { ok: false, error: "One or more motion readings are invalid." };
  }

  return {
    ok: true,
    trip: {
      start_time,
      end_time,
      readings: readings as GpsReading[],
      motion_readings: motion_readings as MotionReading[],
      client_trip_id,
    },
  };
}

