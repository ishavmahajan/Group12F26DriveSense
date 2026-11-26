import { Router, type RequestHandler } from "express";
import type { ScoringQueryService } from "../scoring/score-query-service";
import {
  ScoringError,
  type ScoringService,
} from "../scoring/scoring-service";
import { isTripId } from "../validation/trip-validation";

export function createScoringRouter(
  service: ScoringService | undefined,
  authenticate: RequestHandler,
  queryService?: ScoringQueryService,
  automatic = false,
): Router {
  const router = Router();

  router.get("/:tripId/score", authenticate, async (req, res) => {
    const driverId: string = res.locals.userId;
    const { tripId } = req.params;

    if (typeof tripId !== "string" || !isTripId(tripId)) {
      res.status(400).json({ error: "Trip ID must be a UUID." });
      return;
    }

    if (!queryService) {
      res.status(503).json({ error: "Score retrieval is not enabled." });
      return;
    }

    try {
      const result = await queryService.get(driverId, tripId);
      res.json(result);
    } catch (error) {
      if (error instanceof ScoringError) {
        res.status(error.status).json({ error: error.message });
        return;
      }

      console.error("Unexpected error while retrieving a driving score.");

      res.status(503).json({
        error: "Could not retrieve the driving score.",
      });
    }
  });

  router.post("/:tripId/score", authenticate, async (req, res) => {
    const driverId: string = res.locals.userId;
    const { tripId } = req.params;

    if (typeof tripId !== "string" || !isTripId(tripId)) {
      res.status(400).json({ error: "Trip ID must be a UUID." });
      return;
    }

    if (!service) {
      res.status(503).json({ error: "Scoring is not enabled." });
      return;
    }

    try {
      // In automatic mode the durable worker owns execution. Keep the existing
      // POST as a status-compatible entry point, without bypassing retry bounds.
      if (automatic) {
        if (!queryService) throw new ScoringError(503, "Score retrieval is not enabled.");
        const current = await queryService.get(driverId, tripId);
        if (current.scoring_status === "completed" && (current.score.source !== "rule_based" ||
          current.score.details.rule_version !== "rules-v1-proposed" || current.score.details.engine_version !== "drivesense-v1")) {
          throw new ScoringError(503, "This trip has a demo or older score. A controlled rescore is required.");
        }
        if (current.scoring_status === "failed") {
          res.status(409).json({ error: "Scoring failed. Request an explicit retry if eligible.", failure_code: current.failure_code }); return;
        }
        res.status(current.scoring_status === "pending" || current.scoring_status === "processing" ? 202 : 200).json(current);
        return;
      }
      const result = await service.submit(driverId, tripId);

      res
        .status(result.scoring_status === "processing" ? 202 : 200)
        .json(result);
    } catch (error) {
      if (error instanceof ScoringError) {
        res.status(error.status).json({
          error: error.message,
          failure_code: error.failureCode,
        });
        return;
      }

      console.error("Unexpected error while scoring a trip.");

      res.status(503).json({
        error: "Could not score the trip.",
      });
    }
  });

  return router;
}
