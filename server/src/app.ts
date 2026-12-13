// Builds the Express app without listening, so tests can drive it with Supertest.
import express from "express";
import helmet from "helmet";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Env } from "./config/env.js";
import type { Db } from "./db/prisma.js";
import { createAuthRouter } from "./auth/routes.js";
import { createSessionService } from "./auth/sessionService.js";
import { createRequireAuth } from "./auth/middleware.js";
import { createAuditServices, type AuditServices } from "./audit/services.js";
import type { AppContext } from "./context.js";
import { createContentRouter } from "./modules/content/routes.js";
import { createDocumentsRouter } from "./modules/documents/routes.js";
import { createSharingRouter } from "./modules/sharing/routes.js";
import { createAdminRouter } from "./modules/admin/routes.js";
import { createPdfRenderer, type PdfRenderer } from "./render/pdfRenderer.js";
import { createObjectStore, type ObjectStore } from "./storage/objectStore.js";
import { errorHandler, notFound } from "./middleware/errors.js";
import { requireSameOrigin } from "./middleware/sameOrigin.js";

// `now` exists so tests can move the clock; production always uses the real one.
// The storage, renderer and audit services can be replaced (tests inject their own); production uses the defaults.
export function createApp({
  env,
  db,
  now = () => new Date(),
  store = createObjectStore(env),
  pdf = createPdfRenderer(),
  auditServices = createAuditServices({ env, db, now }),
}: {
  env: Env;
  db: Db;
  now?: () => Date;
  store?: ObjectStore;
  pdf?: PdfRenderer;
  auditServices?: AuditServices;
}) {
  const __filename = fileURLToPath(import.meta.url);
  const __dirname = path.dirname(__filename);
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", env.TRUST_PROXY);

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          imgSrc: ["'self'", "blob:"],
          objectSrc: ["'none'"],
          frameAncestors: ["'none'"],
        },
      },
      referrerPolicy: { policy: "no-referrer" },
    }),
  );

  // API responses can contain confidential data, so nothing is cached.
  app.use("/api", (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  // Reject cross-site state-changing requests before any body is read.
  app.use("/api", requireSameOrigin(env.APP_ORIGIN));
  app.use(express.json({ limit: "16kb" }));

  app.get("/api/health", async (_req, res) => {
    await db.$queryRaw`SELECT 1`;
    res.json({ status: "ok" });
  });

  const sessions = createSessionService(db, now);
  app.use("/api/auth", createAuthRouter({ env, db, sessions, audit: auditServices.audit, now }));

  const ctx: AppContext = {
    env, db, now, store, pdf, auditServices,
    requireAuth: createRequireAuth(sessions, Buffer.from(env.CSRF_SECRET, "base64")),
  };
  // Sharing and content routes live under /api/documents/:id/...
  app.use("/api/documents", createDocumentsRouter(ctx));
  app.use("/api/documents/:id", createSharingRouter(ctx), createContentRouter(ctx));
  app.use("/api/admin", createAdminRouter(ctx));

app.use(express.static(path.resolve(__dirname, "../../web/dist")));
  app.use(notFound);
  app.use(errorHandler);
  return app;
}
