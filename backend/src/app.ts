import express, { type RequestHandler } from "express";
import { previewCors } from "./middleware/preview-cors";
import type { TripUploadRepository } from "./repositories/trip-upload-repository";
import { createTripUploadRouter } from "./routes/trip-uploads";
import type { TripRepository } from "./repositories/trip-repository";
import { createScoringRouter } from "./routes/scoring";
import { createTripRouter } from "./routes/trips";
import type { ScoringQueryService } from "./scoring/score-query-service";
import type { ScoringService } from "./scoring/scoring-service";
import type { ScoringJobRepository } from "./repositories/scoring-job-repository";
import { createScoringLifecycleRouter } from "./routes/scoring-lifecycle";

type AppOptions = {
  tripApiEnabled: boolean;
  tripRepository: TripRepository;
  authenticate: RequestHandler;
  tripUploadRepository?: TripUploadRepository;
  scoringService?: ScoringService;
  scoringQueryService?: ScoringQueryService;
  scoringJobRepository?: ScoringJobRepository;
};

export function createApp(options: AppOptions) {
  const app = express();

  if (options.tripApiEnabled) {
    app.use("/trip-uploads", previewCors, createTripUploadRouter(options.tripUploadRepository, options.authenticate));
  }

  app.use(express.json({ limit: "2mb" }));

  app.get("/health", (_req, res) => {
    res.json({ message: "Backend is working!" });
  });

  if (options.tripApiEnabled) {
    app.use(previewCors);
    app.use("/trips", createScoringLifecycleRouter(options.scoringJobRepository, options.authenticate));

    app.use(
      "/trips",
      createScoringRouter(
        options.scoringService,
        options.authenticate,
        options.scoringQueryService,
        !!options.scoringJobRepository,
      ),
    );

    app.use(
      "/trips",
      createTripRouter(options.tripRepository, options.authenticate),
    );
  }

  return app;
}
