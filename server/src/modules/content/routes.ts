// Secure VIEW and DOWNLOAD.
//
// Every content response follows: PRECHECK (locked) -> slow work (storage, rendering) -> FINAL CHECK (locked) -> send.
// The final check is what makes revocation immediate: if a revocation commits while we were
// fetching or rendering, the final check sees it and nothing is sent. Once the final check has
// committed, the bytes are released and cannot be recalled (documented limitation).
import { Router, type Request, type Response } from "express";
import type { AppContext } from "../../context.js";
import { RateLimiter } from "../../auth/rateLimiter.js";
import { sha256Hex } from "../../content/validate.js";
import { HttpError } from "../../middleware/errors.js";
import { Denial, authorize, isUuid, type Granted, type Tx } from "../../policy/authorize.js";
import { MAX_PAGE_SIDE, renderImagePage, renderRgbaPage } from "../../render/watermark.js";
import { PdfError } from "../../render/pdfRenderer.js";

const VIEW_SESSION_TTL_MS = 15 * 60_000;
const clientIp = (req: Request): string | null => req.ip ?? null;

const noStore = (res: Response) => {
  res.set({
    "Cache-Control": "no-store, no-cache, must-revalidate, private",
    Pragma: "no-cache",
    Expires: "0",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Cross-Origin-Resource-Policy": "same-origin",
  });
};

// RFC 5987 file name, so any Unicode name is safe in the header.
const attachment = (name: string) => `attachment; filename="download"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`;

export function createContentRouter(ctx: AppContext): Router {
  const { db, store, pdf, now, requireAuth } = ctx;
  const { audit } = ctx.auditServices;
  const router = Router({ mergeParams: true });
  const limiter = new RateLimiter({ max: 600, windowMs: 60_000, now: () => now().getTime() });

  const throttle = (userId: string) => {
    const result = limiter.hit(userId);
    if (!result.allowed) throw new HttpError(429, "Too many requests. Try again later.", { headers: { "Retry-After": String(result.retryAfterSeconds) } });
  };

  // Records a FAILED entry (storage or rendering broke) in its own transaction.
  const failed = async (req: Request, action: "DOCUMENT_VIEWED" | "DOCUMENT_DOWNLOADED", documentId: string, reason: string, extra: Record<string, number | string> = {}) => {
    await db.$transaction((tx) =>
      audit.append(tx, { actorId: req.auth!.user.id, action, outcome: "FAILED", documentId, ip: clientIp(req), metadata: { reason, ...extra } }),
    );
  };

  // The stored bytes must still hash to what was recorded at upload. Detects storage tampering.
  const loadVerified = async (storageKey: string, sha256: string): Promise<Buffer | null> => {
    try {
      const bytes = await store.get(storageKey);
      return sha256Hex(bytes) === sha256 ? bytes : null;
    } catch {
      return null;
    }
  };

  // --- Start a view: authorization is checked now and recorded as ONE audit entry ---
  router.post("/views", requireAuth, async (req, res) => {
    const documentId = req.params.id as string;
    if (!isUuid(documentId)) throw new HttpError(404, "Not found");
    throttle(req.auth!.user.id);

    const view = await authorize(
      db,
      audit,
      { auth: req.auth!, ip: clientIp(req), documentId, capability: "view", mode: "share", now: now(), action: "DOCUMENT_VIEWED" },
      async (tx, { actor, document, decision }) => {
        const createdAt = now();
        const created = await tx.viewSession.create({
          data: { documentId, userId: actor.id, sessionId: req.auth!.sessionId, createdAt, expiresAt: new Date(createdAt.getTime() + VIEW_SESSION_TTL_MS) },
        });
        await audit.append(tx, {
          actorId: actor.id,
          action: "DOCUMENT_VIEWED",
          outcome: "SUCCESS",
          documentId,
          ip: clientIp(req),
          metadata: { viewId: created.id, as: decision.relationship, pageCount: document.pageCount },
        });
        return { id: created.id, pageCount: document.pageCount, expiresAt: created.expiresAt };
      },
    );
    res.status(201).json({ view: { ...view, pageUrl: `/api/documents/${documentId}/views/${view.id}/pages/{page}` } });
  });

  // One check, used twice per page request (before and after the slow work).
  const pageGate = (req: Request, documentId: string, viewId: string, page: number, stage: "precheck" | "final") =>
    authorize(
      db,
      audit,
      { auth: req.auth!, ip: clientIp(req), documentId, capability: "view", mode: "share", now: now(), action: "DOCUMENT_VIEWED", auditContext: { page, stage, viewId } },
      async (tx: Tx, context: Granted) => {
        // The view session must belong to THIS user, THIS login session and THIS document, and be unexpired.
        const found = await tx.viewSession.findFirst({
          where: { id: viewId, documentId, userId: context.actor.id, sessionId: req.auth!.sessionId, expiresAt: { gt: now() } },
          select: { id: true },
        });
        if (!found) {
          await audit.append(tx, {
            actorId: context.actor.id, action: "DOCUMENT_VIEWED", outcome: "DENIED", documentId, ip: clientIp(req),
            metadata: { reason: "no_valid_view_session", page, stage, viewId },
          });
          return new Denial(new HttpError(404, "Not found"));
        }
        return context.document;
      },
    );

  // --- One watermarked page as a PNG. Authorization is rechecked on EVERY request. ---
  router.get("/views/:viewId/pages/:page", requireAuth, async (req, res) => {
    const documentId = req.params.id as string;
    const viewId = req.params.viewId as string;
    const page = Number(req.params.page);
    if (!isUuid(documentId) || !isUuid(viewId) || !Number.isInteger(page) || page < 1) throw new HttpError(404, "Not found");
    throttle(req.auth!.user.id);

    const document = await pageGate(req, documentId, viewId, page, "precheck");
    if (page > document.pageCount) throw new HttpError(404, "Not found");

    const original = await loadVerified(document.storageKey, document.sha256);
    if (!original) {
      // If access was withdrawn meanwhile (e.g. the document was deleted and purged), report that, not a storage error.
      await pageGate(req, documentId, viewId, page, "final");
      await failed(req, "DOCUMENT_VIEWED", documentId, "storage_or_integrity_error", { page });
      throw new HttpError(502, "The document could not be read");
    }

    // Identity mark: who is looking, when, and which view. Font-independent (see bitmapFont.ts).
    const stamp = now().toISOString().slice(0, 16).replace("T", " ");
    const lines = [req.auth!.user.email, `${stamp} UTC VIEW ${viewId.slice(0, 8)}`];

    let png: Buffer;
    try {
      if (document.mimeType === "application/pdf") {
        const rendered = await pdf.renderPage(original, page - 1, MAX_PAGE_SIDE);
        png = await renderRgbaPage(rendered.rgba, rendered.width, rendered.height, lines);
      } else {
        png = await renderImagePage(original, lines);
      }
    } catch (error) {
      await failed(req, "DOCUMENT_VIEWED", documentId, error instanceof PdfError ? `render_${error.code}` : "render_error", { page });
      throw new HttpError(error instanceof PdfError && error.code === "busy" ? 503 : 502, "The page could not be rendered");
    }

    // Final check, AFTER the slow work. A revocation that committed meanwhile is caught here.
    await pageGate(req, documentId, viewId, page, "final");

    noStore(res);
    res.type("image/png").send(png);
  });

  // --- Download the original. Needs DOWNLOAD permission or ownership. VIEW is never enough. ---
  router.get("/download", requireAuth, async (req, res) => {
    const documentId = req.params.id as string;
    if (!isUuid(documentId)) throw new HttpError(404, "Not found");
    throttle(req.auth!.user.id);

    const gate = (final: boolean) =>
      authorize(
        db,
        audit,
        { auth: req.auth!, ip: clientIp(req), documentId, capability: "download", mode: "share", now: now(), action: "DOCUMENT_DOWNLOADED", auditContext: { stage: final ? "final" : "precheck" } },
        async (tx, { actor, document, decision }) => {
          if (final) {
            await audit.append(tx, {
              actorId: actor.id, action: "DOCUMENT_DOWNLOADED", outcome: "SUCCESS", documentId, ip: clientIp(req),
              metadata: { as: decision.relationship, sha256: document.sha256, sizeBytes: document.sizeBytes },
            });
          }
          return document;
        },
      );

    const document = await gate(false);
    const bytes = await loadVerified(document.storageKey, document.sha256);
    if (!bytes) {
      await gate(false); // access withdrawn meanwhile? then the answer is the denial, not a storage error
      await failed(req, "DOCUMENT_DOWNLOADED", documentId, "storage_or_integrity_error");
      throw new HttpError(502, "The document could not be read");
    }
    await gate(true); // recheck under lock; records the single SUCCESS entry

    noStore(res);
    res.set({
      "Content-Type": document.mimeType,
      "Content-Length": String(bytes.length),
      "Content-Disposition": attachment(document.originalName),
    });
    res.end(bytes);
  });

  return router;
}

