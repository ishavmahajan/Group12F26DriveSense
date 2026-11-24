import express, { Router, type ErrorRequestHandler, type RequestHandler } from "express";
import type { TripUploadRepository } from "../repositories/trip-upload-repository";
import { isTripId } from "../validation/trip-validation";
import { chunkSequence, validateChunk, validateCreateUpload, validateManifest } from "../validation/trip-upload-validation";

export function createTripUploadRouter(repository: TripUploadRepository | undefined, authenticate: RequestHandler): Router {
  const router = Router();
  router.use(authenticate);
  // Mounted before the legacy 2 MB parser: enforce bytes before JSON normalization.
  router.use(express.json({ limit: 256 * 1024, inflate: false }));
  router.use((_req, res, next) => {
    if (!repository) { res.status(503).json({ error: "Trip uploads are unavailable.", code: "uploads_unavailable" }); return; }
    next();
  });

  router.use("/:uploadId", (req, res, next) => {
    if (!isTripId(req.params.uploadId)) { res.status(400).json({ error: "Upload ID must be a UUID.", code: "invalid_input" }); return; }
    next();
  });

  const respond = (operation: (driverId: string, req: express.Request) => ReturnType<TripUploadRepository["get"]>, kind: "create" | "get" | "chunk" | "finalize"): RequestHandler => async (req, res) => {
    try {
      const result = await operation(res.locals.userId, req);
      if (result.error || !result.data) { res.status(503).json({ error: "Could not process trip upload.", code: "uploads_unavailable" }); return; }
      const data = result.data;
      if (["not_found", "conflict", "invalid"].includes(data.outcome)) {
        const status = data.outcome === "not_found" ? 404 : data.outcome === "conflict" ? 409 : 400;
        res.status(status).json({ error: status === 404 ? "Upload not found." : status === 409 ? "Upload conflicts with stored data or is incomplete." : "Upload data is invalid.", code: data.outcome }); return;
      }
      if (kind === "create") res.status(data.outcome === "created" ? 201 : 200).json({ upload_id: data.upload_id, status: data.status, trip_id: data.trip_id });
      else if (kind === "chunk") res.status(data.outcome === "created" ? 201 : 200).json({ upload_id: data.upload_id, sequence: Number(req.params.sequence), accepted: true });
      else if (kind === "finalize") res.json({ trip_id: data.trip_id, upload_status: "finalized", scoring_status: data.scoring_status });
      else { const { outcome: _outcome, ...progress } = data; res.json(progress); }
    } catch { res.status(503).json({ error: "Could not process trip upload.", code: "uploads_unavailable" }); }
  };

  const validate = <T>(validator: (body: unknown) => { ok: true; value: T } | { ok: false; error: string }): RequestHandler => (req, res, next) => {
    const result = validator(req.body);
    if (!result.ok) { res.status(400).json({ error: result.error, code: "invalid_input" }); return; }
    // Canonical payload is validated once; repositories never receive caller identity fields.
    req.body = result.value;
    next();
  };
  router.post("/", validate(validateCreateUpload), respond((driver, req) => repository!.create(driver, req.body), "create"));
  router.get("/:uploadId", respond((driver, req) => repository!.get(driver, String(req.params.uploadId)), "get"));
  router.put("/:uploadId/chunks/:sequence", (req, res, next) => {
    const sequence = chunkSequence(String(req.params.sequence));
    if (sequence === null) { res.status(400).json({ error: "Chunk sequence must be between 0 and 199.", code: "invalid_input" }); return; }
    next();
  }, validate(validateChunk), respond((driver, req) => repository!.put(driver, String(req.params.uploadId), Number(req.params.sequence), req.body), "chunk"));
  router.post("/:uploadId/finalize", validate(validateManifest), respond((driver, req) => repository!.finalize(driver, String(req.params.uploadId), req.body), "finalize"));
  const errors: ErrorRequestHandler = (error, _req, res, _next) => {
    const status = error.type === "entity.too.large" ? 413 : error.type === "encoding.unsupported" ? 415 : 400;
    res.status(status).json({ error: status === 413 ? "Upload request exceeds 256 KiB." : "Invalid upload JSON or encoding.", code: status === 413 ? "payload_too_large" : "invalid_input" });
  };
  router.use(errors);
  return router;
}
