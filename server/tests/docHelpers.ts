// Shared helpers for the Module 3 tests. Everything talks to the real PostgreSQL test database.
import { randomUUID } from "node:crypto";
import type { Express } from "express";
import { PDFDocument, rgb } from "pdf-lib";
import sharp from "sharp";
import request from "supertest";
import { afterAll, beforeAll } from "vitest";
import { MemoryAnchorStore } from "../src/audit/anchors.js";
import { createAuditServices } from "../src/audit/services.js";
import { createApp } from "../src/app.js";
import type { Env } from "../src/config/env.js";
import { createPdfRenderer } from "../src/render/pdfRenderer.js";
import { MemoryObjectStore, type ObjectStore } from "../src/storage/objectStore.js";
import { ORIGIN, TEST_DOMAIN, db, owner, seedUser, signIn, type Session, type TestUser } from "./authHelpers.js";
import { testEnv } from "./helpers.js";

export { ORIGIN, db, owner, seedUser, signIn, type Session, type TestUser };

export const pdfRenderer = createPdfRenderer({ timeoutMs: 20_000 });

export type World = {
  app: Express;
  store: MemoryObjectStore;
  anchorStore: MemoryAnchorStore;
  audit: ReturnType<typeof createAuditServices>;
  now: { current: Date };
};

// A fresh app with its own in-memory storage and a movable clock.
export function makeWorld(options: { store?: ObjectStore; env?: Partial<Env>; auditOverride?: (a: ReturnType<typeof createAuditServices>) => ReturnType<typeof createAuditServices> } = {}): World {
  const clock = { current: new Date() };
  const now = () => new Date(clock.current);
  const env = { ...testEnv(), ...options.env };
  const anchorStore = new MemoryAnchorStore();
  const store = (options.store as MemoryObjectStore | undefined) ?? new MemoryObjectStore();
  let audit = createAuditServices({ env, db, now, anchorStore, anchorIgnoreBefore: new Date(Date.now() - 1) });
  if (options.auditOverride) audit = options.auditOverride(audit);
  const app = createApp({ env, db, now, store, pdf: pdfRenderer, auditServices: audit });
  return { app, store: store as MemoryObjectStore, anchorStore, audit, now: clock };
}

// The movable clock only matters for view-session expiry. Sessions use the real clock in these tests,
// so tests that move it forward keep it within the 30 minute idle window.

export async function seedAdmin(): Promise<TestUser> {
  const user = await seedUser();
  await (await owner()).query(`UPDATE users SET role = 'ADMIN' WHERE id = $1`, [user.id]);
  return user;
}

export async function removeDocTestData(): Promise<void> {
  const client = await owner();
  const ids = `SELECT id FROM users WHERE email LIKE '%@${TEST_DOMAIN}'`;
  const docs = `SELECT id FROM documents WHERE "ownerId" IN (${ids})`;
  await client.query(`DELETE FROM view_sessions WHERE "userId" IN (${ids}) OR "documentId" IN (${docs})`);
  await client.query(`DELETE FROM permissions WHERE "userId" IN (${ids}) OR "grantedById" IN (${ids}) OR "documentId" IN (${docs})`);
  await client.query(`DELETE FROM document_admins WHERE "adminId" IN (${ids}) OR "documentId" IN (${docs})`);
  await client.query(`DELETE FROM documents WHERE "ownerId" IN (${ids})`);
  await client.query(`DELETE FROM users WHERE email LIKE '%@${TEST_DOMAIN}'`);
}

export function useDocTestLifecycle(): void {
  beforeAll(removeDocTestData);
  afterAll(async () => {
    await removeDocTestData();
    await db.$disconnect();
  });
}

// --- fixtures -------------------------------------------------------------------------------

export async function makePdf(pages = 1, label = "TrustVault test"): Promise<Buffer> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i += 1) {
    const page = doc.addPage([300, 400]);
    page.drawRectangle({ x: 20, y: 20, width: 260, height: 360, color: rgb(0.8, 0.9, 1) });
    page.drawText(`${label} page ${i + 1}`, { x: 40, y: 200, size: 16 });
  }
  return Buffer.from(await doc.save());
}

export const makePng = (width = 64, height = 48, color = "#2060c0") =>
  sharp({ create: { width, height, channels: 3, background: color } }).png().toBuffer();

export const makeJpeg = (width = 64, height = 48, color = "#c06020") =>
  sharp({ create: { width, height, channels: 3, background: color } }).jpeg().toBuffer();

// --- request helpers -------------------------------------------------------------------------

export const as = (app: Express, session: Session) => ({
  get: (path: string) => request(app).get(path).set("Cookie", session.cookie),
  post: (path: string) => request(app).post(path).set("Cookie", session.cookie).set("Origin", ORIGIN).set("X-CSRF-Token", session.csrf),
  put: (path: string) => request(app).put(path).set("Cookie", session.cookie).set("Origin", ORIGIN).set("X-CSRF-Token", session.csrf),
  delete: (path: string) => request(app).delete(path).set("Cookie", session.cookie).set("Origin", ORIGIN).set("X-CSRF-Token", session.csrf),
});

export async function uploadAs(app: Express, session: Session, bytes: Buffer, name = "file.pdf", type?: string) {
  const req = as(app, session).post("/api/documents");
  return req.attach("file", bytes, { filename: name, ...(type ? { contentType: type } : {}) });
}

export async function uploadOk(app: Express, session: Session, bytes: Buffer, name = "file.pdf", type?: string): Promise<string> {
  const res = await uploadAs(app, session, bytes, name, type);
  if (res.status !== 201) throw new Error(`upload failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.document.id as string;
}

export const share = (app: Express, owner_: Session, docId: string, email: string, level: "VIEW" | "DOWNLOAD") =>
  as(app, owner_).put(`/api/documents/${docId}/permissions`).send({ email, level });

export const revoke = (app: Express, actor: Session, docId: string, userId: string) =>
  as(app, actor).delete(`/api/documents/${docId}/permissions/${userId}`);

export const startView = (app: Express, session: Session, docId: string) =>
  as(app, session).post(`/api/documents/${docId}/views`).send({});

// Audit rows for one document, oldest first.
export async function auditFor(documentId: string): Promise<{ seq: string; action: string; outcome: string; actorId: string | null; targetUserId: string | null; metadata: any }[]> {
  const result = await (await owner()).query(
    `SELECT seq::text, action::text, outcome::text, "actorId", "targetUserId", metadata FROM audit_entry WHERE "documentId" = $1 ORDER BY seq`,
    [documentId],
  );
  return result.rows;
}

export const randomDocId = () => randomUUID();

export const buffer = (res: request.Response): Buffer => res.body as Buffer;
export const binary = (req: request.Test) => req.buffer(true).parse((res, cb) => {
  const chunks: Buffer[] = [];
  res.on("data", (c: Buffer) => chunks.push(c));
  res.on("end", () => cb(null, Buffer.concat(chunks)));
});
