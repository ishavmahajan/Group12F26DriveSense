import process from "node:process";
import express from "express";
import { requireAuth } from "./require-auth";
import { supabaseAdmin } from "./supabase-admin";

const app = express();

app.use(express.json({ limit: "2mb" }));

app.get("/health", (_req, res) => {
  res.json({ message: "Backend is working!" });
});

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const developmentEnabled =
  process.env.NODE_ENV === "development" &&
  process.env.ENABLE_DEV_TRIP_API === "true";

if (developmentEnabled) {
  const webPreviewOrigins = new Set([
    "http://localhost:8081",
    "http://127.0.0.1:8081",
  ]);

  // Allow Expo web to send requests with a Supabase access token.
  app.use((req, res, next) => {
    const origin = req.headers.origin;

    if (origin && webPreviewOrigins.has(origin)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");

      if (req.method === "OPTIONS") {
        res.setHeader("Access-Control-Allow-Methods", "GET, POST");
        res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
        res.sendStatus(204);
        return;
      }
    }

    next();
  });

  app.use("/trips", requireAuth);

  app.get("/trips", async (_req, res) => {
    const driverId: string = res.locals.userId;

    const { data, error } = await supabaseAdmin
      .from("trips")
      .select("trip_id, start_time, end_time, scoring_status")
      .eq("driver_id", driverId)
      .not("end_time", "is", null)
      .order("start_time", { ascending: false });

    if (error) {
      console.error("Trip retrieval failed:", error.message);
      res.status(500).json({ error: "Could not retrieve trips." });
      return;
    }

    res.json({ trips: data });
  });

  app.get("/trips/:tripId", async (req, res) => {
    const driverId: string = res.locals.userId;
    const { tripId } = req.params;

    if (!UUID_PATTERN.test(tripId)) {
      res.status(400).json({ error: "Trip ID must be a UUID." });
      return;
    }

    const { data, error } = await supabaseAdmin
      .from("trips")
      .select("trip_id, start_time, end_time, scoring_status")
      .eq("trip_id", tripId)
      .eq("driver_id", driverId)
      .not("end_time", "is", null)
      .maybeSingle();

    if (error) {
      console.error("Trip retrieval failed:", error.message);
      res.status(500).json({ error: "Could not retrieve trip." });
      return;
    }

    if (!data) {
      res.status(404).json({ error: "Trip not found." });
      return;
    }

    res.json({ trip: data });
  });

  app.post("/trips", async (req, res) => {
    const driverId: string = res.locals.userId;
    const body = req.body;

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      res.status(400).json({ error: "A trip object is required." });
      return;
    }

    const {
      start_time,
      end_time,
      readings,
      motion_readings = [],
      client_trip_id = null,
    } = body;

    if (
      client_trip_id !== null &&
      (typeof client_trip_id !== "string" ||
        !UUID_PATTERN.test(client_trip_id))
    ) {
      res.status(400).json({ error: "Client trip ID must be a UUID." });
      return;
    }

    if (typeof start_time !== "string" || typeof end_time !== "string") {
      res.status(400).json({ error: "Start and end times are required." });
      return;
    }

    const start = Date.parse(start_time);
    const end = Date.parse(end_time);

    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) {
      res.status(400).json({ error: "Trip times are invalid." });
      return;
    }

    if (!Array.isArray(readings) || readings.length > 10000) {
      res.status(400).json({
        error: "Readings must be an array with at most 10000 entries.",
      });
      return;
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
      res.status(400).json({ error: "One or more GPS readings are invalid." });
      return;
    }

    if (!Array.isArray(motion_readings) || motion_readings.length > 10000) {
      res.status(400).json({
        error: "Motion readings must be an array with at most 10000 entries.",
      });
      return;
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
      res.status(400).json({ error: "One or more motion readings are invalid." });
      return;
    }

    try {
      const { data, error } = await supabaseAdmin.rpc("save_trip_idempotent", {
        p_driver_id: driverId,
        p_client_trip_id: client_trip_id,
        p_start_time: start_time,
        p_end_time: end_time,
        p_readings: readings,
        p_motion_readings: motion_readings,
      });

      if (error) {
        console.error("Trip save failed:", error.message);
        res.status(500).json({ error: "Could not save the trip." });
        return;
      }

      res.status(201).json({
        message: "Trip saved successfully.",
        trip_id: data,
      });
    } catch {
      console.error("Unexpected error while saving a trip.");
      res.status(500).json({ error: "Could not save the trip." });
    }
  });
}

app.listen(3000, "127.0.0.1", () => {
  console.log("Backend running at http://127.0.0.1:3000");
});