import process from "node:process";
import express from "express";
import { supabaseAdmin } from "./supabase-admin";

const app = express();

app.use(express.json({ limit: "2mb" }));

app.get("/health", (req, res) => {
  res.json({ message: "Backend is working!" });
});

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const developmentEnabled =
  process.env.NODE_ENV === "development" &&
  process.env.ENABLE_DEV_TRIP_API === "true";

if (developmentEnabled) {
  const driverId = process.env.DEV_TEST_DRIVER_ID;

  if (!driverId) {
    throw new Error("Missing DEV_TEST_DRIVER_ID in backend/.env");
  }

  // Let the Expo web preview (a different port) read and save trips. Phones and
  // emulators don't need this; browsers block cross-port requests without it.
  const webPreviewOrigins = new Set([
    "http://localhost:8081",
    "http://127.0.0.1:8081",
  ]);

  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && webPreviewOrigins.has(origin)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");

      // Saving sends JSON, so the browser first asks (OPTIONS) whether it may
      if (req.method === "OPTIONS") {
        res.setHeader("Access-Control-Allow-Methods", "GET, POST");
        res.setHeader("Access-Control-Allow-Headers", "Content-Type");
        res.sendStatus(204);
        return;
      }
    }
    next();
  });

  app.get("/trips", async (_req, res) => {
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

  // One completed trip, for the trip details screen. Only the test driver's
  // trips are returned; anything else is a 404.
  app.get("/trips/:tripId", async (req, res) => {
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
    const body = req.body;

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      res.status(400).json({ error: "A trip object is required." });
      return;
    }

    const { start_time, end_time, readings } = body;

    if (
      typeof start_time !== "string" ||
      typeof end_time !== "string"
    ) {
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

      const reading = value as Record<string, unknown>;
      const { recorded_at, latitude, longitude, speed_mps } = reading;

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

    try {
      const { data, error } = await supabaseAdmin.rpc("save_trip", {
        p_driver_id: driverId,
        p_start_time: start_time,
        p_end_time: end_time,
        p_readings: readings,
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

// Local computer only while using the temporary test-driver endpoint.
app.listen(3000, "127.0.0.1", () => {
  console.log("Backend running at http://127.0.0.1:3000");
});