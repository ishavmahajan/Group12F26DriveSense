import express, { type RequestHandler } from "express";
import { previewCors } from "./middleware/preview-cors";
import type { TripRepository } from "./repositories/trip-repository";
import { createTripRouter } from "./routes/trips";

type AppOptions = {
  tripApiEnabled: boolean;
  tripRepository: TripRepository;
  authenticate: RequestHandler;
};

export function createApp(options: AppOptions) {
  const app = express();
  app.use(express.json({ limit: "2mb" }));

  app.get("/health", (_req, res) => {
    res.json({ message: "Backend is working!" });
  });

  if (options.tripApiEnabled) {
    app.use(previewCors);
    app.use("/trips", createTripRouter(options.tripRepository, options.authenticate));
  }

  return app;
}
