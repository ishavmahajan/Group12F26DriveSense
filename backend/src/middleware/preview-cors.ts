import type { RequestHandler } from "express";

const WEB_PREVIEW_ORIGINS = new Set([
  "http://localhost:8081",
  "http://127.0.0.1:8081",
]);

// Browsers need CORS when Expo web and the backend use different ports.
export const previewCors: RequestHandler = (req, res, next) => {
  const origin = req.headers.origin;

  if (origin && WEB_PREVIEW_ORIGINS.has(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");

    if (req.method === "OPTIONS") {
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
      res.sendStatus(204);
      return;
    }
  }

  next();
};

