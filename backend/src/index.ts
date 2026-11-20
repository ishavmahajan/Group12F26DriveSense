import process from "node:process";
import { createApp } from "./app";
import { createScoringRepository } from "./repositories/scoring-repository";
import { createTripRepository } from "./repositories/trip-repository";
import { requireAuth } from "./require-auth";
import { createMockScoringAdapter } from "./scoring/mock-scoring-adapter";
import { createScoringService } from "./scoring/scoring-service";
import { supabaseAdmin } from "./supabase-admin";

const scoringMode = process.env.SCORING_MODE ?? "disabled";

if (scoringMode !== "disabled" && scoringMode !== "mock") {
  throw new Error("SCORING_MODE must be disabled or mock.");
}

if (scoringMode === "mock" && process.env.NODE_ENV !== "development") {
  throw new Error("Mock scoring is only available in development.");
}

const scoringService =
  scoringMode === "mock"
    ? createScoringService(
        createScoringRepository(supabaseAdmin),
        createMockScoringAdapter(),
      )
    : undefined;

const app = createApp({
  tripApiEnabled:
    process.env.NODE_ENV === "development" &&
    process.env.ENABLE_DEV_TRIP_API === "true",
  tripRepository: createTripRepository(supabaseAdmin),
  authenticate: requireAuth,
  scoringService,
});

const host = process.env.HOST ?? "127.0.0.1";

app.listen(3000, host, () => {
  console.log(`Backend running at http://${host}:3000`);
});