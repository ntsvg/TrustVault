import { Router, type Request } from "express";
import type { AuditService } from "../audit/log.js";
import type { Env } from "../config/env.js";
import type { Db } from "../db/prisma.js";
import { HttpError } from "../middleware/errors.js";
import { parseBody } from "../middleware/validate.js";
import { AUTH_LIMITS } from "./config.js";
import { clearSessionCookie, readSessionToken, setSessionCookie } from "./cookies.js";
import { createRequireAuth } from "./middleware.js";
import { getDummyPasswordHash, passwordHasher } from "./passwords.js";
import { RateLimiter } from "./rateLimiter.js";
import { loginSchema, registerSchema } from "./schemas.js";
import type { SessionService } from "./sessionService.js";
import { csrfTokenFor, hashSessionToken } from "./tokens.js";

type Deps = { env: Env; db: Db; sessions: SessionService; audit: AuditService; now: () => Date };

const publicUserSelect = { id: true, email: true, displayName: true, role: true } as const;

export function createAuthRouter({ env, db, sessions, audit, now }: Deps): Router {
  const router = Router();
  const csrfSecret = Buffer.from(env.CSRF_SECRET, "base64");
  const requireAuth = createRequireAuth(sessions, csrfSecret);

  const clock = () => now().getTime();
  const limiter = (limit: { max: number; windowMs: number }) => new RateLimiter({ ...limit, now: clock });
  const loginPerIp = limiter(AUTH_LIMITS.loginPerIp);
  const loginPerAccount = limiter(AUTH_LIMITS.loginPerAccount);
  const registerPerIp = limiter(AUTH_LIMITS.registerPerIp);

  const enforce = (result: { allowed: boolean; retryAfterSeconds: number }): void => {
    if (!result.allowed) {
      throw new HttpError(429, "Too many attempts. Try again later.", {
        headers: { "Retry-After": String(result.retryAfterSeconds) },
      });
    }
  };
  const clientIp = (req: Request): string => req.ip ?? "unknown";

  // --- Registration. Creates an account only; the person then logs in. ---
  router.post("/register", async (req, res) => {
    const { email, displayName, password } = parseBody(registerSchema, req.body);
    enforce(registerPerIp.hit(clientIp(req))); // before the expensive hash

    const passwordHash = await passwordHasher.hash(password);
    try {
      // role and status are never taken from the client; the database forces role USER.
      // The audit entry commits in the same transaction as the account.
      const user = await db.$transaction(async (tx) => {
        const created = await tx.user.create({ data: { email, displayName, passwordHash }, select: publicUserSelect });
        await audit.append(tx, { actorId: created.id, action: "USER_REGISTERED", outcome: "SUCCESS", ip: clientIp(req) });
        return created;
      });
      res.status(201).json({ user });
    } catch (error) {
      // Unique violation on email. Catching it, rather than checking first, is race-free.
      if ((error as { code?: string })?.code === "P2002") {
        // The failed transaction rolled back, so the denial is recorded on its own.
        await db.$transaction((tx) =>
          audit.append(tx, { actorId: null, action: "USER_REGISTERED", outcome: "DENIED", ip: clientIp(req), metadata: { reason: "email_exists" } }),
        );
        throw new HttpError(409, "An account with this email already exists");
      }
      throw error;
    }
  });

  // --- Login ---
  router.post("/login", async (req, res) => {
    const { email, password } = parseBody(loginSchema, req.body);
    enforce(loginPerIp.hit(clientIp(req)));
    enforce(loginPerAccount.hit(email)); // counts unknown emails too, so it reveals nothing

    const user = await db.user.findUnique({
      where: { email },
      select: { ...publicUserSelect, passwordHash: true, status: true },
    });

    // Always run one full Argon2id verification, even for unknown emails.
    const passwordOk = await passwordHasher.verify(user?.passwordHash ?? (await getDummyPasswordHash()), password);

    // One message for unknown email, wrong password and disabled account.
    if (!user || !passwordOk || user.status !== "ACTIVE") {
      // The response is identical for all three cases; the audit log keeps the real reason.
      const reason = user && passwordOk ? "account_disabled" : "invalid_credentials";
      await db.$transaction((tx) =>
        audit.append(tx, { actorId: user?.id ?? null, action: "LOGIN", outcome: "DENIED", ip: clientIp(req), metadata: { reason } }),
      );
      throw new HttpError(401, "Invalid email or password");
    }

    loginPerAccount.reset(email);

    // Fresh token on every login (prevents session fixation). A session cookie the
    // browser already holds is deleted in the same transaction.
    const previous = readSessionToken(req);
    const { token } = await db.$transaction(async (tx) => {
      if (previous) await tx.session.deleteMany({ where: { tokenHash: hashSessionToken(previous) } });
      const created = await sessions.create(tx, user.id);
      await audit.append(tx, { actorId: user.id, action: "LOGIN", outcome: "SUCCESS", ip: clientIp(req) });
      return created;
    });

    setSessionCookie(res, token);
    const { id, displayName, role } = user;
    res.json({ user: { id, email: user.email, displayName, role }, csrfToken: csrfTokenFor(csrfSecret, token) });
  });

  // --- Everything below needs a valid session (and, for POST, a CSRF token) ---
  router.get("/me", requireAuth, (req, res) => {
    const { user, sessionToken } = req.auth!;
    res.json({ user, csrfToken: csrfTokenFor(csrfSecret, sessionToken) });
  });

  router.post("/logout", requireAuth, async (req, res) => {
    const { user, sessionToken } = req.auth!;
    await db.$transaction(async (tx) => {
      const removed = await sessions.revoke(sessionToken, tx);
      await audit.append(tx, {
        actorId: user.id,
        action: "LOGOUT",
        outcome: removed === 0 ? "NOOP" : "SUCCESS", // 0: another request already ended this session
        ip: clientIp(req),
        metadata: { scope: "current" },
      });
    });
    clearSessionCookie(res);
    res.status(204).end();
  });

  router.post("/logout-all", requireAuth, async (req, res) => {
    const { user } = req.auth!;
    await db.$transaction(async (tx) => {
      const removed = await sessions.revokeAllForUser(user.id, tx);
      await audit.append(tx, {
        actorId: user.id,
        action: "LOGOUT",
        outcome: removed === 0 ? "NOOP" : "SUCCESS",
        ip: clientIp(req),
        metadata: { scope: "all", sessionsRevoked: removed },
      });
    });
    clearSessionCookie(res);
    res.status(204).end();
  });

  return router;
}
