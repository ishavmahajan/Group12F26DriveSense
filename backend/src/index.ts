import { scoringMode } from "./scoring/scoring-mode";
import { createScoringJobRepository } from "./repositories/scoring-job-repository";
import { automaticScoringEnabled, createScoringWorker } from "./scoring/scoring-worker";
import { createRuleBasedScoringAdapter, GPS_DRIVING_RULE_VERSION } from "./scoring/rule-based-scoring-adapter";
import { createTomTomSpeedLimitProvider } from "./scoring/tomtom-speed-limit-provider";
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

const mode = scoringMode();

const tripRepository = createTripRepository(supabaseAdmin);
const scoringRepository = createScoringRepository(supabaseAdmin);
const scoringAttempts = createScoringAttemptRepository(supabaseAdmin);

const scoringService =
  mode === "mock"
    ? createScoringService(
        scoringRepository,
        createRetryingScoringAdapter(createMockScoringAdapter()),
        scoringAttempts,
      )
    : mode === "rule_based"
      ? createScoringService(scoringRepository,
          createRuleBasedScoringAdapter(createTomTomSpeedLimitProvider({
            enabled: process.env.TOMTOM_SPEED_LIMITS_ENABLED === "true",
            apiKey: process.env.TOMTOM_API_KEY, maxRequests: 8, timeoutMs: 8000,
          }), { gpsFallback: true }),
          scoringAttempts, GPS_DRIVING_RULE_VERSION)
      : undefined;

const scoringQueryService = createScoringQueryService(
  tripRepository,
  scoringRepository,
);

const autoEnabled = automaticScoringEnabled(mode);
const scoringJobs = autoEnabled ? createScoringJobRepository(supabaseAdmin) : undefined;
const worker = scoringJobs && scoringService ? createScoringWorker(scoringJobs, scoringService) : undefined;

const app = createApp({
  tripApiEnabled:
    process.env.NODE_ENV === "development" &&
    process.env.ENABLE_DEV_TRIP_API === "true",
  tripRepository,
  authenticate: requireAuth,
  tripUploadRepository: createTripUploadRepository(supabaseAdmin),
  scoringService,
  scoringQueryService,
  scoringJobRepository: scoringJobs,
});

const host = process.env.HOST ?? "127.0.0.1";

const server = app.listen(3000, host, () => {
  console.log(`Backend running at http://${host}:3000`);
  worker?.start();
});

// Stop claiming new work. An interrupted attempt remains recoverable by its
// database lease; completion/failure from an older process is token guarded.
for (const signal of ["SIGTERM", "SIGINT"] as const) process.once(signal, () => {
  worker?.stop();
  server.close();
});
