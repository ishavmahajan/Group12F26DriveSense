import process from "node:process";
import { createApp } from "./app";
import { createScoringAttemptRepository } from "./repositories/scoring-attempt-repository";
import { createScoringRepository } from "./repositories/scoring-repository";
import { createTripRepository } from "./repositories/trip-repository";
import { createTripUploadRepository } from "./repositories/trip-upload-repository";
import { requireAuth } from "./require-auth";
import { createMockScoringAdapter } from "./scoring/mock-scoring-adapter";
import { createRetryingScoringAdapter } from "./scoring/retrying-scoring-adapter";
import { createScoringQueryService } from "./scoring/score-query-service";
import { createScoringService } from "./scoring/scoring-service";
import { supabaseAdmin } from "./supabase-admin";

const scoringMode = process.env.SCORING_MODE ?? "disabled";

if (scoringMode !== "disabled" && scoringMode !== "mock") {
  throw new Error("SCORING_MODE must be disabled or mock.");
}

if (scoringMode === "mock" && process.env.NODE_ENV !== "development") {
  throw new Error("Mock scoring is only available in development.");
}

const tripRepository = createTripRepository(supabaseAdmin);
const scoringRepository = createScoringRepository(supabaseAdmin);
const scoringAttempts = createScoringAttemptRepository(supabaseAdmin);

const scoringService =
  scoringMode === "mock"
    ? createScoringService(
        scoringRepository,
        createRetryingScoringAdapter(createMockScoringAdapter()),
        scoringAttempts,
      )
    : undefined;

const scoringQueryService = createScoringQueryService(
  tripRepository,
  scoringRepository,
);

const app = createApp({
  tripApiEnabled:
    process.env.NODE_ENV === "development" &&
    process.env.ENABLE_DEV_TRIP_API === "true",
  tripRepository,
  authenticate: requireAuth,
  tripUploadRepository: createTripUploadRepository(supabaseAdmin),
  scoringService,
  scoringQueryService,
});

const host = process.env.HOST ?? "127.0.0.1";

app.listen(3000, host, () => {
  console.log(`Backend running at http://${host}:3000`);
});
