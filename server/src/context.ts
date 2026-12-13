// Everything a route module needs, created once in createApp and passed down explicitly.
import type { RequestHandler } from "express";
import type { AuditServices } from "./audit/services.js";
import type { Env } from "./config/env.js";
import type { Db } from "./db/prisma.js";
import type { ObjectStore } from "./storage/objectStore.js";
import type { PdfRenderer } from "./render/pdfRenderer.js";

export type AppContext = {
  env: Env;
  db: Db;
  now: () => Date;
  store: ObjectStore;
  pdf: PdfRenderer;
  auditServices: AuditServices;
  requireAuth: RequestHandler;
};
