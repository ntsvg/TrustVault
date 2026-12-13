import { Router, type Request } from "express";
import multer from "multer";
import { z } from "zod";
import type { AppContext } from "../../context.js";
import { RateLimiter } from "../../auth/rateLimiter.js";
import { MAX_UPLOAD_BYTES, sanitizeFileName, sha256Hex, validateUpload } from "../../content/validate.js";
import { HttpError } from "../../middleware/errors.js";
import { authorize, isUuid, lockActor, Denial } from "../../policy/authorize.js";
import { presentDocument } from "./present.js";
import { purgeDocument } from "./purge.js";
import { deleteWithRetry, newStorageKey } from "../../storage/objectStore.js";

const clientIp = (req: Request): string | null => req.ip ?? null;

// Memory storage: the file is validated before anything is written anywhere.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 4, fieldSize: 1_024, parts: 6 },
  defParamCharset: "utf8",
}).single("file");

const runUpload = (req: Request, res: Parameters<typeof upload>[1]) =>
  new Promise<void>((resolve, reject) => upload(req, res, (error?: unknown) => (error ? reject(error) : resolve())));

const sha256Field = z.string().regex(/^[0-9a-fA-F]{64}$/);

export function createDocumentsRouter(ctx: AppContext): Router {
  const { db, store, pdf, now, requireAuth } = ctx;
  const { audit } = ctx.auditServices;
  const router = Router();
  const uploads = new RateLimiter({ max: 20, windowMs: 60_000, now: () => now().getTime() });

  // The :id parameter must be a UUID. Anything else is "not found", exactly like a missing document.
  router.param("id", (req, res, next, id: string) => {
    if (!isUuid(id)) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    next();
  });

  // --- Upload ---
  router.post("/", requireAuth, async (req, res) => {
    const user = req.auth!.user;
    const limited = uploads.hit(user.id);
    if (!limited.allowed) {
      throw new HttpError(429, "Too many uploads. Try again later.", { headers: { "Retry-After": String(limited.retryAfterSeconds) } });
    }

    try {
      await runUpload(req, res);
    } catch (error) {
      if ((error as { code?: string })?.code === "LIMIT_FILE_SIZE") throw new HttpError(413, "The file is larger than 10 MB");
      throw new HttpError(400, "Invalid upload");
    }
    const file = req.file;
    if (!file) throw new HttpError(400, 'Send the file in a multipart field named "file"');

    const claimed = req.body?.sha256 === undefined ? undefined : sha256Field.safeParse(req.body.sha256);
    if (claimed && !claimed.success) throw new HttpError(400, "sha256 must be 64 hex characters");

    const fail = async (reason: string, error: HttpError): Promise<never> => {
      await db.$transaction((tx) =>
        audit.append(tx, { actorId: user.id, action: "DOCUMENT_UPLOADED", outcome: "FAILED", ip: clientIp(req), metadata: { reason } }),
      );
      throw error;
    };

    // 1. Decide what the bytes really are. Nothing is stored until this passes.
    let checked;
    try {
      checked = await validateUpload({
        bytes: file.buffer,
        declaredMime: file.mimetype && file.mimetype !== "application/octet-stream" ? file.mimetype : undefined,
        claimedSha256: claimed?.data,
        pdf,
      });
    } catch (error) {
      if (error instanceof HttpError) return fail(error.message, error);
      throw error;
    }

    // 2. Write to private storage under a server-generated key, then read it back and compare hashes.
    const storageKey = newStorageKey();
    try {
      await store.put(storageKey, file.buffer);
      if (sha256Hex(await store.get(storageKey)) !== checked.sha256) throw new Error("stored bytes differ from uploaded bytes");
    } catch (error) {
      console.error("upload storage failure", error);
      await deleteWithRetry(store, storageKey);
      return fail("storage_error", new HttpError(502, "The file could not be stored"));
    }

    // 3. Database transaction. If it fails for ANY reason, the stored object is removed.
    try {
      const created = await db.$transaction(
        async (tx) => {
          const actor = await lockActor(tx, req.auth!, now());
          if (!actor) {
            await audit.append(tx, { actorId: user.id, action: "DOCUMENT_UPLOADED", outcome: "DENIED", ip: clientIp(req), metadata: { reason: "session_ended" } });
            return new Denial(new HttpError(401, "Authentication required"));
          }
          const doc = await tx.document.create({
            data: {
              ownerId: user.id,
              originalName: sanitizeFileName(file.originalname),
              mimeType: checked.mimeType,
              sizeBytes: file.size,
              pageCount: checked.pageCount,
              sha256: checked.sha256,
              storageKey,
            },
          });
          await audit.append(tx, {
            actorId: user.id,
            action: "DOCUMENT_UPLOADED",
            outcome: "SUCCESS",
            documentId: doc.id,
            ip: clientIp(req),
            metadata: { mimeType: doc.mimeType, sizeBytes: doc.sizeBytes, pageCount: doc.pageCount, sha256: doc.sha256 },
          });
          return doc;
        },
        { maxWait: 10_000, timeout: 20_000 },
      );
      if (created instanceof Denial) {
        await deleteWithRetry(store, storageKey);
        throw created.error;
      }
      res.status(201).json({ document: presentDocument(created, { actor: user, hasActiveDelegation: false, level: null }) });
    } catch (error) {
      if (!(error instanceof HttpError)) await deleteWithRetry(store, storageKey); // safe cleanup after a failed transaction
      throw error;
    }
  });

  // --- List: owned, shared with me, or administered by me. Never everything. ---
  router.get("/", requireAuth, async (req, res) => {
    const { user } = req.auth!;
    const rows = await db.document.findMany({
      where: {
        status: "ACTIVE",
        OR: [
          { ownerId: user.id },
          { permissions: { some: { userId: user.id, revokedAt: null } } },
          ...(user.role === "ADMIN" ? [{ admins: { some: { adminId: user.id, revokedAt: null } } }] : []),
        ],
      },
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      take: 100,
      include: {
        permissions: { where: { userId: user.id, revokedAt: null }, select: { level: true } },
        admins: { where: { adminId: user.id, revokedAt: null }, select: { adminId: true } },
      },
    });
    res.json({
      documents: rows.map((row) =>
        presentDocument(row, { actor: user, hasActiveDelegation: row.admins.length > 0, level: row.permissions[0]?.level ?? null }),
      ),
    });
  });

  // --- Metadata. Denials are audited; successful metadata reads are not (see docs). ---
  router.get("/:id", requireAuth, async (req, res) => {
    const documentId = req.params.id as string;
    const body = await authorize(
      db,
      audit,
      { auth: req.auth!, ip: clientIp(req), documentId, capability: "metadata", mode: "share", now: now(), action: "DOCUMENT_METADATA_READ" },
      async (tx, { document, actor, decision, level }) => {
        const view = presentDocument(document, { actor, hasActiveDelegation: decision.relationship === "admin", level });
        if (!decision.capabilities.has("manage")) return { document: view };
        const [permissions, admins] = await Promise.all([
          tx.permission.findMany({
            where: { documentId, revokedAt: null },
            select: { userId: true, level: true, grantedById: true, grantedAt: true, user: { select: { email: true, displayName: true } } },
            orderBy: { grantedAt: "asc" },
          }),
          tx.documentAdmin.findMany({
            where: { documentId, revokedAt: null },
            select: { adminId: true, createdAt: true, admin: { select: { email: true, displayName: true } } },
          }),
        ]);
        return {
          document: view,
          permissions: permissions.map((p) => ({ userId: p.userId, email: p.user.email, displayName: p.user.displayName, level: p.level, grantedById: p.grantedById, grantedAt: p.grantedAt })),
          admins: admins.map((a) => ({ userId: a.adminId, email: a.admin.email, displayName: a.admin.displayName, since: a.createdAt })),
        };
      },
    );
    res.json(body);
  });

  // --- Delete: owner or delegated admin. Step 1 is transactional, step 2 purges storage. ---
  router.delete("/:id", requireAuth, async (req, res) => {
    const documentId = req.params.id as string;
    const deleted = await authorize(
      db,
      audit,
      { auth: req.auth!, ip: clientIp(req), documentId, capability: "manage", mode: "update", now: now(), action: "DOCUMENT_DELETED" },
      async (tx, { document, actor, decision }) => {
        const at = now();
        await tx.document.update({ where: { id: documentId }, data: { status: "DELETED", deletedAt: at } });
        await tx.viewSession.deleteMany({ where: { documentId } });
        await audit.append(tx, {
          actorId: actor.id,
          action: "DOCUMENT_DELETED",
          outcome: "SUCCESS",
          documentId,
          ip: clientIp(req),
          metadata: { as: decision.relationship, sha256: document.sha256 },
        });
        return { id: document.id, storageKey: document.storageKey };
      },
    );
    // After commit: the document is already unreadable. Removing bytes is retried by the sweep if it fails.
    const purged = await purgeDocument(db, store, deleted, now());
    res.json({ deleted: true, purged });
  });

  // --- Per-document audit trail for the owner and delegated admins ---
  router.get("/:id/audit", requireAuth, async (req, res) => {
    const documentId = req.params.id as string;
    const limit = z.coerce.number().int().min(1).max(200).catch(50).parse(req.query.limit);
    const entries = await authorize(
      db,
      audit,
      { auth: req.auth!, ip: clientIp(req), documentId, capability: "manage", mode: "share", now: now(), action: "DOCUMENT_METADATA_READ", auditContext: { resource: "audit_trail" } },
      (tx) =>
        tx.auditEntry.findMany({
          where: { documentId },
          orderBy: { seq: "desc" },
          take: limit,
          select: { seq: true, occurredAt: true, actorId: true, targetUserId: true, action: true, outcome: true },
        }),
    );
    res.json({ entries: entries.map((e) => ({ ...e, seq: e.seq.toString() })) });
  });

  return router;
}
