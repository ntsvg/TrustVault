// Operator endpoints for the audit log. They need the global ADMIN role; that role grants
// NO access to documents (only per-document delegation does).
import { Router, type Request } from "express";
import { z } from "zod";
import type { AppContext } from "../../context.js";
import { recordDenial } from "../../policy/authorize.js";
import { HttpError } from "../../middleware/errors.js";

const clientIp = (req: Request): string | null => req.ip ?? null;

export function createAdminRouter(ctx: AppContext): Router {
  const { db, requireAuth } = ctx;
  const { audit, anchors, check } = ctx.auditServices;
  const router = Router();

  const requireAdminRole =
    (action: "AUDIT_READ" | "AUDIT_VERIFIED" | "AUDIT_ANCHORED") =>
    async (req: Request, _res: unknown, next: (error?: unknown) => void) => {
      if (req.auth!.user.role !== "ADMIN") {
        await recordDenial(db, audit, { actorId: req.auth!.user.id, action, outcome: "DENIED", ip: clientIp(req), metadata: { reason: "not_admin" } });
        throw new HttpError(403, "Forbidden");
      }
      next();
    };

  router.get("/audit", requireAuth, requireAdminRole("AUDIT_READ"), async (req, res) => {
    const limit = z.coerce.number().int().min(1).max(200).catch(50).parse(req.query.limit);
    const before = z.coerce.bigint().positive().optional().catch(undefined).parse(req.query.before);
    const rows = await db.auditEntry.findMany({
      where: before ? { seq: { lt: before } } : {},
      orderBy: { seq: "desc" },
      take: limit,
    });
    res.json({ entries: rows.map((row) => ({ ...row, seq: row.seq.toString() })) });
  });

  // POST because it writes an AUDIT_VERIFIED entry.
  router.post("/audit/verify", requireAuth, requireAdminRole("AUDIT_VERIFIED"), async (req, res) => {
    const report = await ctx.auditServices.verifyAndRecord({ id: req.auth!.user.id, ip: clientIp(req) });
    res.status(report.ok ? 200 : 409).json(report);
  });

  router.post("/audit/anchors", requireAuth, requireAdminRole("AUDIT_ANCHORED"), async (req, res) => {
    const result = await anchors.create({ id: req.auth!.user.id, ip: clientIp(req) });
    res.status(result.outcome === "SUCCESS" ? 201 : 200).json(result);
  });

  void check;
  return router;
}
