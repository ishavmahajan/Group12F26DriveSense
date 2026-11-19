import process from "node:process";
import { createApp } from "./app";
import { createTripRepository } from "./repositories/trip-repository";
import { requireAuth } from "./require-auth";
import { supabaseAdmin } from "./supabase-admin";

const app = createApp({
  tripApiEnabled:
    process.env.NODE_ENV === "development" &&
    process.env.ENABLE_DEV_TRIP_API === "true",
  tripRepository: createTripRepository(supabaseAdmin),
  authenticate: requireAuth,
});

const host = process.env.HOST ?? "127.0.0.1";

app.listen(3000, host, () => {
  console.log(`Backend running at http://${host}:3000`);
});