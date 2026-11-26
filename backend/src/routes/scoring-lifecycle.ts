import { Router, type RequestHandler } from "express";
import type { ScoringJobRepository } from "../repositories/scoring-job-repository";
import { isTripId } from "../validation/trip-validation";

export function createScoringLifecycleRouter(jobs: ScoringJobRepository | undefined, authenticate: RequestHandler) {
  const router = Router();
  for (const action of ["retry", "rescore"] as const) {
    router.post(`/:tripId/score/${action}`, authenticate, async (req, res) => {
      const tripId = req.params.tripId;
      if (typeof tripId !== "string" || !isTripId(tripId)) {
        res.status(400).json({ error: "Trip ID must be a UUID." }); return;
      }
      if (!jobs) { res.status(503).json({ error: "Automatic scoring is not enabled." }); return; }
      try {
        const result = await jobs.request(res.locals.userId, tripId, action);
        if (result.error || !result.data) throw new Error("Request failed");
        switch (result.data) {
          case "not_found": res.status(404).json({ error: "Trip not found." }); return;
          case "conflict": res.status(409).json({ error: "This trip is not eligible for this scoring action." }); return;
          case "cooldown": res.set("Retry-After", "60").status(429).json({ error: "Please wait before requesting scoring again." }); return;
          case "queued": case "processing":
            res.status(202).json({ trip_id: tripId, scoring_status: result.data === "queued" ? "pending" : "processing" }); return;
          default: throw new Error("Invalid state");
        }
      } catch { res.status(503).json({ error: "Could not request scoring." }); }
    });
  }
  return router;
}
