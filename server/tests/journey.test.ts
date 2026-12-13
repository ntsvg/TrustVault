// Module 5: the whole product journey over HTTP against real PostgreSQL, plus an injection sweep.
// Each step is something a person does in the web app; each assertion is a security expectation.
import { describe, expect, it } from "vitest";
import request from "supertest";
import { ORIGIN, PASSWORD, TEST_DOMAIN, post, sessionFrom, setCookieHeaders } from "./authHelpers.js";
import {
  as, auditFor, binary, db, makeJpeg, makePdf, makePng, makeWorld, owner, revoke, seedAdmin, seedUser, share, signIn, startView, uploadAs, uploadOk, useDocTestLifecycle,
} from "./docHelpers.js";
import { randomUUID } from "node:crypto";

useDocTestLifecycle();

const page = (app: any, s: any, doc: string, view: string, n: number) => binary(as(app, s).get(`/api/documents/${doc}/views/${view}/pages/${n}`));
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

describe("full journey (steps 1 to 15)", () => {
  it("register, login, upload three formats, share, view, download, revoke, delegate, audit, logout", async () => {
    const w = makeWorld();
    const app = w.app;

    // 1-2. Register through the API, then log in with the new account.
    const email = `${randomUUID()}@${TEST_DOMAIN}`;
    const reg = await post(app, "/api/auth/register").send({ email, displayName: "Alice Journey", password: PASSWORD });
    expect(reg.status).toBe(201);
    expect(JSON.stringify(reg.body)).not.toMatch(/passwordHash|argon2/i);
    const aliceUser = { id: reg.body.user.id as string, email, password: PASSWORD, displayName: "Alice Journey" };

    // 3. A session: cookie is HttpOnly + SameSite and the token is not in the body.
    const loginRes = await post(app, "/api/auth/login").send({ email, password: PASSWORD });
    expect(loginRes.status).toBe(200);
    const cookieHeader = setCookieHeaders(loginRes).find((h) => h.startsWith("__Host-tv_session="))!;
    expect(cookieHeader).toMatch(/HttpOnly/i);
    expect(cookieHeader).toMatch(/SameSite=Lax/i);
    expect(cookieHeader).toMatch(/Secure/i);
    expect(cookieHeader).toMatch(/Path=\//);
    const alice = sessionFrom(loginRes, aliceUser);
    expect(JSON.stringify(loginRes.body)).not.toContain(alice.token);
    expect((await as(app, alice).get("/api/auth/me")).body.user.email).toBe(email);

    const [bob, carol] = [await signIn(app), await signIn(app)];

    // 4. Upload PDF, PNG and JPEG.
    const pdf = await makePdf(3, "Journey");
    const png = await makePng(200, 100);
    const jpeg = await makeJpeg(200, 100);
    const pdfId = await uploadOk(app, alice, pdf, "contract.pdf");
    const pngId = await uploadOk(app, alice, png, "scan.png");
    const jpgId = await uploadOk(app, alice, jpeg, "photo.jpg");

    // 5. Owned and shared lists.
    expect((await as(app, alice).get("/api/documents")).body.documents.map((d: any) => d.id).sort()).toEqual([pdfId, pngId, jpgId].sort());
    expect((await as(app, bob).get("/api/documents")).body.documents).toEqual([]);

    // 6-7. VIEW for Bob (pdf), DOWNLOAD for Carol (png).
    expect((await share(app, alice, pdfId, bob.user.email, "VIEW")).status).toBe(200);
    expect((await share(app, alice, pngId, carol.user.email, "DOWNLOAD")).status).toBe(200);
    const bobList = (await as(app, bob).get("/api/documents")).body.documents;
    expect(bobList).toHaveLength(1);
    expect(bobList[0].access).toMatchObject({ relationship: "shared", level: "VIEW", canView: true, canDownload: false, canManage: false });

    // 8. Watermarked pages: PNG images, never the original bytes, and no storage URL anywhere.
    const view = await startView(app, bob, pdfId);
    expect(view.status).toBe(201);
    expect(JSON.stringify(view.body)).not.toMatch(/supabase|https?:\/\/|signed|token=/i);
    const p1 = await page(app, bob, pdfId, view.body.view.id, 1);
    expect(p1.status).toBe(200);
    expect(p1.headers["content-type"]).toBe("image/png");
    expect(p1.headers["cache-control"]).toMatch(/no-store|private/);
    expect(Buffer.from(p1.body).subarray(0, 4).equals(PNG_MAGIC)).toBe(true);
    expect(Buffer.from(p1.body).includes(Buffer.from("%PDF"))).toBe(false);
    expect((await page(app, bob, pdfId, view.body.view.id, view.body.view.pageCount + 1)).status).toBe(404);

    // For a PNG original, the VIEW image must still be a re-render, not the original file.
    const carolView = await startView(app, carol, pngId);
    const carolPage = await page(app, carol, pngId, carolView.body.view.id, 1);
    expect(carolPage.status).toBe(200);
    expect(Buffer.from(carolPage.body).equals(png)).toBe(false);

    // 9. Download only when authorized.
    expect((await binary(as(app, bob).get(`/api/documents/${pdfId}/download`))).status).toBe(403); // VIEW only
    const carolDownload = await binary(as(app, carol).get(`/api/documents/${pngId}/download`));
    expect(carolDownload.status).toBe(200);
    expect(Buffer.from(carolDownload.body).equals(png)).toBe(true);
    expect(carolDownload.headers["content-disposition"]).toMatch(/^attachment/);
    expect((await binary(as(app, carol).get(`/api/documents/${pdfId}/download`))).status).toBe(404); // no relationship
    const jpgDownload = await binary(as(app, alice).get(`/api/documents/${jpgId}/download`));
    expect(Buffer.from(jpgDownload.body).equals(jpeg)).toBe(true);

    // 10-11. Revoke Bob; the very next requests are denied, including the existing view session.
    expect((await revoke(app, alice, pdfId, bob.user.id)).status).toBe(200);
    expect((await page(app, bob, pdfId, view.body.view.id, 1)).status).toBe(404);
    expect((await startView(app, bob, pdfId)).status).toBe(404);
    expect((await as(app, bob).get(`/api/documents/${pdfId}`)).status).toBe(404);
    expect((await as(app, bob).get("/api/documents")).body.documents).toEqual([]);

    // 12-13. Delegated admin: owner appoints; admin manages but cannot read content.
    const admin = await signIn(app, await seedAdmin());
    expect((await as(app, carol).put(`/api/documents/${pdfId}/admins`).send({ email: admin.user.email })).status).toBe(404); // carol has no relationship to the pdf
    expect((await as(app, alice).put(`/api/documents/${pdfId}/admins`).send({ email: bob.user.email })).status).toBeGreaterThanOrEqual(400); // not an ADMIN-role account
    expect((await as(app, alice).put(`/api/documents/${pdfId}/admins`).send({ email: admin.user.email })).status).toBe(200);
    expect((await as(app, admin).get(`/api/documents/${pdfId}`)).status).toBe(200);
    expect((await startView(app, admin, pdfId)).status).toBe(403);
    expect((await binary(as(app, admin).get(`/api/documents/${pdfId}/download`))).status).toBe(403);
    expect((await as(app, admin).put(`/api/documents/${pdfId}/admins`).send({ email: admin.user.email })).status).toBe(403); // admins cannot appoint
    expect((await share(app, admin, pdfId, admin.user.email, "VIEW")).status).toBeGreaterThanOrEqual(400); // no self-grant
    expect((await share(app, admin, pdfId, bob.user.email, "VIEW")).status).toBe(200); // but can manage sharing
    expect((await as(app, admin).delete(`/api/documents/${pdfId}/admins/${admin.user.id}`)).status).toBe(403); // and cannot remove admins
    expect((await as(app, alice).delete(`/api/documents/${pdfId}/admins/${admin.user.id}`)).status).toBe(200);
    expect((await as(app, admin).get(`/api/documents/${pdfId}`)).status).toBe(404);

    // 14. Audit history exists, is ordered, and names the events that just happened.
    const trail = (await as(app, alice).get(`/api/documents/${pdfId}/audit`)).body.entries as { action: string; outcome: string }[];
    const actions = trail.map((e) => e.action);
    for (const wanted of ["DOCUMENT_UPLOADED", "SHARE_SET", "SHARE_REVOKED", "DOCUMENT_ADMIN_ADDED", "DOCUMENT_ADMIN_REMOVED", "DOCUMENT_VIEWED"]) {
      expect(actions, `missing ${wanted}`).toContain(wanted);
    }
    expect((await auditFor(pdfId)).length).toBeGreaterThanOrEqual(trail.length);
    expect((await as(app, carol).get(`/api/documents/${pngId}/audit`)).status).toBe(403); // DOWNLOAD recipients cannot read the trail

    // 15. Logout and logout-all.
    const second = await signIn(app, aliceUser);
    expect((await as(app, alice).post("/api/auth/logout").send({})).status).toBe(204);
    expect((await as(app, alice).get("/api/auth/me")).status).toBe(401);
    expect((await as(app, second).get("/api/auth/me")).status).toBe(200);
    const third = await signIn(app, aliceUser);
    expect((await as(app, second).post("/api/auth/logout-all").send({})).status).toBe(204);
    expect((await as(app, second).get("/api/auth/me")).status).toBe(401);
    expect((await as(app, third).get("/api/auth/me")).status).toBe(401);
    expect((await as(app, bob).get("/api/auth/me")).status).toBe(200); // other users are unaffected
  });
});

describe("upload validation through the API", () => {
  it("rejects wrong content (type spoofing), empty files, oversize and too many pages; accepts exactly the limits", async () => {
    const w = makeWorld();
    const s = await signIn(w.app);
    const html = Buffer.from("<html><script>alert(1)</script></html>");
    expect((await uploadAs(w.app, s, html, "evil.pdf", "application/pdf")).status).toBe(415);
    expect((await uploadAs(w.app, s, html, "evil.png", "image/png")).status).toBe(415);
    expect((await uploadAs(w.app, s, Buffer.alloc(0), "empty.pdf", "application/pdf")).status).toBeGreaterThanOrEqual(400);
    expect((await uploadAs(w.app, s, Buffer.alloc(10 * 1024 * 1024 + 1, 1), "big.pdf", "application/pdf")).status).toBe(413);
    expect((await uploadAs(w.app, s, await makePdf(51), "long.pdf", "application/pdf")).status).toBe(422);
    expect((await uploadAs(w.app, s, await makePdf(50), "limit.pdf", "application/pdf")).status).toBe(201);
    // a PNG that claims to be a PDF is judged by content, not by the declared type
    expect((await uploadAs(w.app, s, await makePng(), "x.pdf", "application/pdf")).status).toBeLessThan(500);
    expect((await as(w.app, s).get("/api/documents")).body.documents.every((d: any) => !/^\/|\.\./.test(d.name))).toBe(true);
  }, 120_000);

  it("a hostile file name cannot escape: it is stored under a generated key and sent only as an attachment", async () => {
    const w = makeWorld();
    const s = await signIn(w.app);
    const id = await uploadOk(w.app, s, await makePng(), '../../etc/passwd"\r\nX-Evil: 1.png', "image/png");
    const res = await binary(as(w.app, s).get(`/api/documents/${id}/download`));
    expect(res.status).toBe(200);
    expect(res.headers["x-evil"]).toBeUndefined();
    expect(res.headers["content-disposition"]).toMatch(/^attachment/);
    expect([...w.store.objects.keys()].length).toBeGreaterThan(0);
    for (const key of w.store.objects.keys()) expect(key).not.toMatch(/passwd|\.\.|X-Evil/);
  });
});

describe("SQL injection sweep", () => {
  const payloads = ["' OR '1'='1", "'; DROP TABLE users; --", "\" OR \"\"=\"", "1; SELECT pg_sleep(5)", "' UNION SELECT passwordHash FROM users --", "${jndi:ldap://x}", "\u0000"];

  it("no payload in any input reaches the database as SQL: no 500s, no rows changed, tables intact", async () => {
    const w = makeWorld();
    const s = await signIn(w.app);
    const id = await uploadOk(w.app, s, await makePng(), "a.png");
    const client = await owner();
    const before = (await client.query("SELECT (SELECT count(*) FROM users) u, (SELECT count(*) FROM documents) d")).rows[0];
    const statuses: number[] = [];
    const t0 = Date.now();
    for (const p of payloads) {
      const enc = encodeURIComponent(p);
      statuses.push(
        (await post(w.app, "/api/auth/login").send({ email: p, password: p })).status,
        (await post(w.app, "/api/auth/register").send({ email: p, displayName: p, password: p })).status,
        (await as(w.app, s).get(`/api/documents/${enc}`)).status,
        (await as(w.app, s).get(`/api/documents/${id}/audit?limit=${enc}`)).status,
        (await as(w.app, s).get(`/api/admin/audit?before=${enc}&limit=${enc}`)).status,
        (await as(w.app, s).put(`/api/documents/${id}/permissions`).send({ email: p, level: p })).status,
        (await as(w.app, s).put(`/api/documents/${id}/admins`).send({ email: p })).status,
        (await as(w.app, s).delete(`/api/documents/${id}/permissions/${enc}`)).status,
        (await as(w.app, s).get(`/api/documents/${id}/views/${enc}/pages/${enc}`)).status,
        (await uploadAs(w.app, s, await makePng(), p, "image/png")).status,
      );
    }
    expect(statuses.filter((c) => c >= 500)).toEqual([]);
    expect(Date.now() - t0).toBeLessThan(60_000); // pg_sleep never ran
    const after = (await client.query("SELECT (SELECT count(*) FROM users) u, (SELECT count(*) FROM documents) d")).rows[0];
    expect(Number(after.u)).toBe(Number(before.u)); // nothing registered by an injection
    expect(Number(after.d)).toBeGreaterThanOrEqual(Number(before.d)); // only the (legitimate) filename uploads
    expect((await client.query("SELECT to_regclass('public.users') AS t")).rows[0].t).toBe("users");
    expect(await db.user.count({ where: { email: { contains: "OR '1'='1" } } })).toBe(0);
  }, 120_000);
});

describe("Origin and CSRF on the real routes", () => {
  it("every state-changing route refuses a wrong or missing Origin and a wrong or missing CSRF token", async () => {
    const w = makeWorld();
    const s = await signIn(w.app);
    const id = await uploadOk(w.app, s, await makePng(), "a.png");
    const routes: [string, string][] = [
      ["post", "/api/documents"], ["put", `/api/documents/${id}/permissions`], ["delete", `/api/documents/${id}`],
      ["put", `/api/documents/${id}/admins`], ["post", `/api/documents/${id}/views`], ["post", "/api/auth/logout"], ["post", "/api/auth/logout-all"],
      ["post", "/api/admin/audit/verify"], ["post", "/api/admin/audit/anchors"],
    ];
    for (const [method, path] of routes) {
      const base = () => (request(w.app) as any)[method](path).set("Cookie", s.cookie);
      expect((await base().set("Origin", "https://evil.example").set("X-CSRF-Token", s.csrf).send({})).status, `${method} ${path} evil origin`).toBe(403);
      expect((await base().set("X-CSRF-Token", s.csrf).send({})).status, `${method} ${path} no origin`).toBe(403);
      expect((await base().set("Origin", ORIGIN).send({})).status, `${method} ${path} no csrf`).toBe(403);
      expect((await base().set("Origin", ORIGIN).set("X-CSRF-Token", "x".repeat(43)).send({})).status, `${method} ${path} bad csrf`).toBe(403);
    }
    expect((await as(w.app, s).get(`/api/documents/${id}`)).status).toBe(200); // still alive after all those refusals
  });

  it("another user's CSRF token does not work on my session", async () => {
    const w = makeWorld();
    const [a, b] = [await signIn(w.app), await signIn(w.app)];
    const res = await request(w.app).post("/api/auth/logout").set("Cookie", a.cookie).set("Origin", ORIGIN).set("X-CSRF-Token", b.csrf);
    expect(res.status).toBe(403);
  });
});

describe("concurrent access while revoking (real PostgreSQL)", () => {
  it("once the revoke has returned, no content request succeeds; before it, requests are served or refused, never 5xx", async () => {
    const w = makeWorld();
    const [alice, bob] = [await signIn(w.app), await signIn(w.app)];
    const id = await uploadOk(w.app, alice, await makePdf(3), "c.pdf");
    await share(w.app, alice, id, bob.user.email, "DOWNLOAD");
    const view = await startView(w.app, bob, id);
    const hammer = async () => {
      const codes: number[] = [];
      for (let i = 0; i < 12; i += 1) {
        codes.push((await page(w.app, bob, id, view.body.view.id, (i % 3) + 1)).status, (await binary(as(w.app, bob).get(`/api/documents/${id}/download`))).status);
      }
      return codes;
    };
    const running = Promise.all([hammer(), hammer(), hammer()]);
    await new Promise((r) => setTimeout(r, 20));
    expect((await revoke(w.app, alice, id, bob.user.id)).status).toBe(200);
    const after = await Promise.all([hammer(), hammer()]); // started after the revoke returned
    const during = (await running).flat();
    expect(during.filter((c) => c >= 500)).toEqual([]);
    expect(during.every((c) => [200, 404].includes(c))).toBe(true);
    expect(after.flat().every((c) => c === 404)).toBe(true);
  }, 120_000);
});
