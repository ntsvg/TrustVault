import type { RequestHandler } from "express";
import { HttpError } from "../middleware/errors.js";
import { SAFE_METHODS } from "../middleware/sameOrigin.js";
import { CSRF_HEADER } from "./config.js";
import { clearSessionCookie, readSessionToken } from "./cookies.js";
import type { SessionService } from "./sessionService.js";
import { csrfTokenFor, safeEqual } from "./tokens.js";

// Put this in front of every route that needs a signed-in user.
//  1. The user is found ONLY from the session cookie, never from the body, query or headers.
//  2. State-changing requests must also carry the matching CSRF token (second CSRF layer).
// Because the check lives here, a new route cannot forget it.
export function createRequireAuth(sessions: SessionService, csrfSecret: Buffer): RequestHandler {
  return async (req, res, next) => {
    const token = readSessionToken(req);
    const auth = token ? await sessions.authenticate(token) : null;

    if (!token || !auth) {
      if (token) clearSessionCookie(res); // the browser holds a dead session; tell it to drop it
      throw new HttpError(401, "Authentication required");
    }

    if (!SAFE_METHODS.has(req.method)) {
      const sent = req.get(CSRF_HEADER);
      if (!sent || !safeEqual(sent, csrfTokenFor(csrfSecret, token))) {
        throw new HttpError(403, "Invalid CSRF token");
      }
    }

    req.auth = auth;
    next();
  };
}
