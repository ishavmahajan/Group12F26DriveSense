import { Router, type RequestHandler } from "express";
import type { TripRepository } from "../repositories/trip-repository";
import { isTripId, validateTripPayload } from "../validation/trip-validation";

export function createTripRouter(
  repository: TripRepository,
  authenticate: RequestHandler,
): Router {
  const router = Router();
  router.use(authenticate);

  router.get("/", async (_req, res) => {
    const driverId: string = res.locals.userId;
    const { data, error } = await repository.listCompleted(driverId);

    if (error) {
      console.error("Trip retrieval failed:", error.message);
      res.status(500).json({ error: "Could not retrieve trips." });
      return;
    }

    res.json({ trips: data });
  });

  router.get("/:tripId", async (req, res) => {
    const driverId: string = res.locals.userId;
    const { tripId } = req.params;

    if (!isTripId(tripId)) {
      res.status(400).json({ error: "Trip ID must be a UUID." });
      return;
    }

    const { data, error } = await repository.findCompleted(driverId, tripId);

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

  router.post("/", async (req, res) => {
    const driverId: string = res.locals.userId;
    const result = validateTripPayload(req.body);

    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }

    try {
      const { data, error } = await repository.save(driverId, result.trip);

      if (error) {
        if (error.code === "PT409") {
          res.status(409).json({ error: "This recording uses chunked upload.", code: "upload_conflict" });
          return;
        }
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

  return router;
}

