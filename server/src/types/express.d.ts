import type { AuthContext } from "../auth/types.js";

declare global {
  namespace Express {
    interface Request {
      // Set only by requireAuth, and only from a validated server-side session.
      auth?: AuthContext;
    }
  }
}

export {};
