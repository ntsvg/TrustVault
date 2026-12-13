// Sharing and admin delegation. Every handler follows the same shape:
//   authorize(...)  -> locks, rechecks, decides  -> granted callback does the change and its audit entry
// so nothing here can forget the permission check or the audit entry.
import { Router, type Request } from "express";
import { z } from "zod";
import type { AppContext } from "../../context.js";
import { RateLimiter } from "../../auth/rateLimiter.js";
import { HttpError } from "../../middleware/errors.js";
import { parseBody } from "../../middleware/validate.js";
import { Denial, authorize, isUuid, type Granted, type Tx } from "../../policy/authorize.js";

const clientIp = (req: Request): string | null => req.ip ?? null;

const shareSchema = z.strictObject({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  level: z.enum(["VIEW", "DOWNLOAD"]),
});
const adminSchema = z.strictObject({ email: z.string().trim().toLowerCase().pipe(z.email()) });

export function createSharingRouter(ctx: AppContext): Router {
  const { db, now, requireAuth } = ctx;
  const { audit } = ctx.auditServices;
  const router = Router({ mergeParams: true });
  const lookups = new RateLimiter({ max: 60, windowMs: 60_000, now: () => now().getTime() });

  const throttle = (userId: string) => {
    const result = lookups.hit(userId);
    if (!result.allowed) throw new HttpError(429, "Too many requests. Try again later.", { headers: { "Retry-After": String(result.retryAfterSeconds) } });
  };

  // Records a DENIED entry inside the open transaction and hands back the response error.
  const deny = async (tx: Tx, req: Request, context: Granted, action: "SHARE_SET" | "SHARE_REVOKED" | "DOCUMENT_ADMIN_ADDED" | "DOCUMENT_ADMIN_REMOVED", status: number, message: string, reason: string) => {
    await audit.append(tx, {
      actorId: context.actor.id,
      action,
      outcome: "DENIED",
      documentId: context.document.id,
      targetUserId: context.target?.id ?? null,
      ip: clientIp(req),
      metadata: { reason },
    });
    return new Denial(new HttpError(status, message));
  };

  // --- Create or change a share. Owner or delegated admin. ---
  router.put("/permissions", requireAuth, async (req, res) => {
    const documentId = req.params.id as string;
    if (!isUuid(documentId)) throw new HttpError(404, "Not found");
    const { email, level } = parseBody(shareSchema, req.body);
    throttle(req.auth!.user.id);

    const result = await authorize(
      db,
      audit,
      { auth: req.auth!, ip: clientIp(req), documentId, capability: "manage", mode: "update", now: now(), action: "SHARE_SET", target: { email }, auditContext: { level } },
      async (tx, context) => {
        const { target, actor, document, decision } = context;
        const entry = { actorId: actor.id, documentId, ip: clientIp(req), action: "SHARE_SET" as const };

        // Nobody grants access to themselves (the database CHECK is the backstop).
        if (target && target.id === actor.id) return deny(tx, req, context, "SHARE_SET", 403, "You cannot grant access to yourself", "self_grant");
        if (!target) return deny(tx, req, context, "SHARE_SET", 404, "No user with that email", "unknown_recipient");
        if (target.status !== "ACTIVE") return deny(tx, req, context, "SHARE_SET", 422, "That user cannot receive access", "recipient_disabled");
        if (target.id === document.ownerId) return deny(tx, req, context, "SHARE_SET", 422, "The owner already has full access", "recipient_is_owner");

        // The document row is locked FOR UPDATE, so nobody else can change this document's shares now.
        const existing = await tx.permission.findUnique({ where: { documentId_userId: { documentId, userId: target.id } } });
        const active = existing && existing.revokedAt === null;

        if (active && existing.level === level) {
          await audit.append(tx, { ...entry, outcome: "NOOP", targetUserId: target.id, metadata: { level, as: decision.relationship } });
          return { changed: false, level };
        }
        if (existing) {
          await tx.permission.update({
            where: { id: existing.id },
            data: { level, grantedById: actor.id, grantedAt: now(), revokedAt: null },
          });
        } else {
          await tx.permission.create({ data: { documentId, userId: target.id, level, grantedById: actor.id, grantedAt: now() } });
        }
        await audit.append(tx, {
          ...entry,
          outcome: "SUCCESS",
          targetUserId: target.id,
          metadata: { level, previousLevel: active ? existing.level : null, as: decision.relationship },
        });
        return { changed: true, level };
      },
    );
    res.json(result);
  });

  // --- Revoke a share. Takes effect for the very next access check. ---
  router.delete("/permissions/:userId", requireAuth, async (req, res) => {
    const documentId = req.params.id as string;
    const userId = req.params.userId as string;
    if (!isUuid(documentId) || !isUuid(userId)) throw new HttpError(404, "Not found");

    const result = await authorize(
      db,
      audit,
      { auth: req.auth!, ip: clientIp(req), documentId, capability: "manage", mode: "update", now: now(), action: "SHARE_REVOKED", target: { id: userId } },
      async (tx, { actor, decision }) => {
        const entry = { actorId: actor.id, documentId, targetUserId: userId, ip: clientIp(req), action: "SHARE_REVOKED" as const };
        const existing = await tx.permission.findUnique({ where: { documentId_userId: { documentId, userId } } });

        if (!existing || existing.revokedAt !== null) {
          await audit.append(tx, { ...entry, outcome: "NOOP", metadata: { as: decision.relationship } });
          return { changed: false };
        }
        await tx.permission.update({ where: { id: existing.id }, data: { revokedAt: now() } });
        await tx.viewSession.deleteMany({ where: { documentId, userId } });
        await audit.append(tx, { ...entry, outcome: "SUCCESS", metadata: { previousLevel: existing.level, as: decision.relationship } });
        return { changed: true };
      },
    );
    res.json(result);
  });

  // --- Appoint a delegated admin for THIS document. Owner only. ---
  router.put("/admins", requireAuth, async (req, res) => {
    const documentId = req.params.id as string;
    if (!isUuid(documentId)) throw new HttpError(404, "Not found");
    const { email } = parseBody(adminSchema, req.body);
    throttle(req.auth!.user.id);

    const result = await authorize(
      db,
      audit,
      { auth: req.auth!, ip: clientIp(req), documentId, capability: "appoint", mode: "update", now: now(), action: "DOCUMENT_ADMIN_ADDED", target: { email } },
      async (tx, context) => {
        const { target, actor, document } = context;
        if (!target) return deny(tx, req, context, "DOCUMENT_ADMIN_ADDED", 404, "No user with that email", "unknown_target");
        if (target.id === document.ownerId) return deny(tx, req, context, "DOCUMENT_ADMIN_ADDED", 422, "The owner cannot be appointed admin", "target_is_owner");
        if (target.status !== "ACTIVE" || target.role !== "ADMIN") {
          return deny(tx, req, context, "DOCUMENT_ADMIN_ADDED", 422, "Only active users with the ADMIN role can be appointed", "target_not_admin");
        }

        const existing = await tx.documentAdmin.findUnique({ where: { documentId_adminId: { documentId, adminId: target.id } } });
        const entry = { actorId: actor.id, documentId, targetUserId: target.id, ip: clientIp(req), action: "DOCUMENT_ADMIN_ADDED" as const };

        if (existing && existing.revokedAt === null) {
          await audit.append(tx, { ...entry, outcome: "NOOP", metadata: {} });
          return { changed: false };
        }
        if (existing) await tx.documentAdmin.update({ where: { documentId_adminId: { documentId, adminId: target.id } }, data: { revokedAt: null, createdAt: now() } });
        else await tx.documentAdmin.create({ data: { documentId, adminId: target.id, createdAt: now() } });
        await audit.append(tx, { ...entry, outcome: "SUCCESS", metadata: {} });
        return { changed: true };
      },
    );
    res.json(result);
  });

  router.delete("/admins/:adminId", requireAuth, async (req, res) => {
    const documentId = req.params.id as string;
    const adminId = req.params.adminId as string;
    if (!isUuid(documentId) || !isUuid(adminId)) throw new HttpError(404, "Not found");

    const result = await authorize(
      db,
      audit,
      { auth: req.auth!, ip: clientIp(req), documentId, capability: "appoint", mode: "update", now: now(), action: "DOCUMENT_ADMIN_REMOVED", target: { id: adminId } },
      async (tx, { actor }) => {
        const entry = { actorId: actor.id, documentId, targetUserId: adminId, ip: clientIp(req), action: "DOCUMENT_ADMIN_REMOVED" as const };
        const existing = await tx.documentAdmin.findUnique({ where: { documentId_adminId: { documentId, adminId } } });
        if (!existing || existing.revokedAt !== null) {
          await audit.append(tx, { ...entry, outcome: "NOOP", metadata: {} });
          return { changed: false };
        }
        await tx.documentAdmin.update({ where: { documentId_adminId: { documentId, adminId } }, data: { revokedAt: now() } });
        await audit.append(tx, { ...entry, outcome: "SUCCESS", metadata: {} });
        return { changed: true };
      },
    );
    res.json(result);
  });

  return router;
}
