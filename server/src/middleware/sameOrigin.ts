import type { RequestHandler } from "express";
import { HttpError } from "./errors.js";

export const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

// First CSRF layer. Browsers always attach Origin to cross-site requests and it
// cannot be forged by a page, so a state-changing request must come from our own origin.
// A missing or "null" Origin is rejected too. Applies to login and register as well.
export const requireSameOrigin =
  (allowedOrigin: string): RequestHandler =>
  (req, _res, next) => {
    if (SAFE_METHODS.has(req.method) || req.get("origin") === allowedOrigin) return next();
    next(new HttpError(403, "Request origin not allowed"));
  };
