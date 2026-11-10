import type { NextFunction, Request, Response } from "express";
import { supabase } from "./supabase";

export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const token = req.get("Authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];

  if (!token) {
    res.status(401).json({ error: "A valid access token is required." });
    return;
  }

  try {
    const { data, error } = await supabase.auth.getUser(token);

    if (error && ![400, 401, 403].includes(error.status ?? 0)) {
      res.status(503).json({ error: "Could not verify the session right now." });
      return;
    }

    if (error || !data.user) {
      res.status(401).json({ error: "Invalid or expired access token." });
      return;
    }

    res.locals.userId = data.user.id;
  } catch {
    res.status(503).json({ error: "Could not verify the session right now." });
    return;
  }

  next();
}