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

app.listen(3000, "127.0.0.1", () => {
  console.log("Backend running at http://127.0.0.1:3000");
});
