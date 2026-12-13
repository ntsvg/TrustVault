// G1 (unauthorized access / IDOR), G3 (VIEW vs DOWNLOAD), G4 (owner-only and delegated admin management).
import { describe, expect, it } from "vitest";
import {
  as, auditFor, binary, db, makePng, makePdf, makeWorld, owner, randomDocId, revoke, seedAdmin, share, signIn, startView, uploadOk, useDocTestLifecycle,
} from "./docHelpers.js";

useDocTestLifecycle();

async function scene() {
  const w = makeWorld();
  const bytes = await makePng(120, 90);
  const [alice, bob, carol, dave] = [await signIn(w.app), await signIn(w.app), await signIn(w.app), await signIn(w.app)];
  const id = await uploadOk(w.app, alice, bytes, "secret.png");
  return { w, bytes, alice, bob, carol, dave, id };
}

describe("G1: IDOR and unauthorized access", () => {
  it("every document endpoint returns 401 without a session", async () => {
    const { w, id } = await scene();
    const request = (await import("supertest")).default;
    const O = "http://localhost:5173";
    const calls = [
      request(w.app).get("/api/documents"),
      request(w.app).get(`/api/documents/${id}`),
      request(w.app).get(`/api/documents/${id}/download`),
      request(w.app).get(`/api/documents/${id}/audit`),
      request(w.app).post(`/api/documents/${id}/views`).set("Origin", O),
      request(w.app).put(`/api/documents/${id}/permissions`).set("Origin", O),
      request(w.app).delete(`/api/documents/${id}`).set("Origin", O),
    ];
    for (const call of calls) expect((await call).status).toBe(401);
  });

  it("a stranger gets the SAME 404 for a real document and a random id (no enumeration)", async () => {
    const { w, carol, id } = await scene();
    const probes = [
      (docId: string) => as(w.app, carol).get(`/api/documents/${docId}`),
      (docId: string) => binary(as(w.app, carol).get(`/api/documents/${docId}/download`)),
      (docId: string) => as(w.app, carol).post(`/api/documents/${docId}/views`).send({}),
      (docId: string) => as(w.app, carol).delete(`/api/documents/${docId}`),
      (docId: string) => as(w.app, carol).put(`/api/documents/${docId}/permissions`).send({ email: carol.user.email, level: "VIEW" }),
      (docId: string) => as(w.app, carol).get(`/api/documents/${docId}/audit`),
    ];
    for (const probe of probes) {
      const real = await probe(id);
      const fake = await probe(randomDocId());
      expect(real.status).toBe(404);
      expect(fake.status).toBe(404);
      expect(JSON.stringify(real.body)).toBe(JSON.stringify(fake.body));
    }
    expect(await db.document.findUnique({ where: { id } })).toMatchObject({ status: "ACTIVE" }); // the delete attempt did nothing
  });

  it("a malformed id is 404, never a server error", async () => {
    const { w, alice } = await scene();
    for (const bad of ["1", "not-a-uuid", "00000000-0000-0000-0000-00000000000g", "%27%20OR%201=1"]) {
      expect((await as(w.app, alice).get(`/api/documents/${bad}`)).status).toBe(404);
    }
  });

  it("the user is taken from the session only: an injected userId/ownerId changes nothing", async () => {
    const { w, alice, carol, id } = await scene();
    const res = await as(w.app, carol).get(`/api/documents/${id}?userId=${alice.user.id}&ownerId=${alice.user.id}`).set("X-User-Id", alice.user.id);
    expect(res.status).toBe(404);
    const list = await as(w.app, carol).get(`/api/documents?userId=${alice.user.id}`);
    expect(list.body.documents).toEqual([]);
    const up = await as(w.app, carol).post("/api/documents").field("ownerId", alice.user.id).attach("file", await makePng(), "x.png");
    expect(up.status).toBe(201);
    expect(up.body.document.ownerId).toBe(carol.user.id);
  });

  it("denied attempts are audited with the real document id and outcome DENIED", async () => {
    const { w, carol, id } = await scene();
    await as(w.app, carol).get(`/api/documents/${id}`);
    await binary(as(w.app, carol).get(`/api/documents/${id}/download`));
    const denied = (await auditFor(id)).filter((e) => e.outcome === "DENIED");
    expect(denied.map((e) => e.action)).toEqual(["DOCUMENT_METADATA_READ", "DOCUMENT_DOWNLOADED"]);
    expect(denied.every((e) => e.actorId === carol.user.id)).toBe(true);
  });

  it("a user whose account is disabled loses access even with a live session", async () => {
    const { w, alice, bob, id } = await scene();
    await share(w.app, alice, id, bob.user.email, "DOWNLOAD");
    expect((await binary(as(w.app, bob).get(`/api/documents/${id}/download`))).status).toBe(200);
    await (await owner()).query(`UPDATE users SET status = 'DISABLED' WHERE id = $1`, [bob.user.id]);
    expect((await binary(as(w.app, bob).get(`/api/documents/${id}/download`))).status).toBe(401);
  });
});

describe("G3: VIEW is not DOWNLOAD", () => {
  it("VIEW: can open a view and fetch watermarked pages, but download is 403", async () => {
    const { w, alice, bob, id, bytes } = await scene();
    await share(w.app, alice, id, bob.user.email, "VIEW");

    const download = await binary(as(w.app, bob).get(`/api/documents/${id}/download`));
    expect(download.status).toBe(403);

    const view = await startView(w.app, bob, id);
    expect(view.status).toBe(201);
    const page = await binary(as(w.app, bob).get(view.body.view.pageUrl.replace("{page}", "1")));
    expect(page.status).toBe(200);
    expect(page.headers["content-type"]).toBe("image/png");
    expect(Buffer.from(page.body).equals(bytes)).toBe(false); // not the original
    expect(Buffer.from(page.body).subarray(0, 4).toString("hex")).toBe("89504e47");
  });

  it("DOWNLOAD: gets the exact original bytes with attachment headers", async () => {
    const { w, alice, bob, id, bytes } = await scene();
    await share(w.app, alice, id, bob.user.email, "DOWNLOAD");
    const res = await binary(as(w.app, bob).get(`/api/documents/${id}/download`));
    expect(res.status).toBe(200);
    expect(Buffer.from(res.body).equals(bytes)).toBe(true);
    expect(res.headers["content-disposition"]).toMatch(/^attachment;/);
    expect(res.headers["cache-control"]).toMatch(/no-store/);
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
  });

  it("the owner can download and view; downloading is audited once", async () => {
    const { w, alice, id, bytes } = await scene();
    const res = await binary(as(w.app, alice).get(`/api/documents/${id}/download`));
    expect(Buffer.from(res.body).equals(bytes)).toBe(true);
    expect((await auditFor(id)).filter((e) => e.action === "DOCUMENT_DOWNLOADED" && e.outcome === "SUCCESS")).toHaveLength(1);
  });

  it("downgrading DOWNLOAD to VIEW takes the download away at once; upgrading gives it", async () => {
    const { w, alice, bob, id } = await scene();
    await share(w.app, alice, id, bob.user.email, "DOWNLOAD");
    expect((await binary(as(w.app, bob).get(`/api/documents/${id}/download`))).status).toBe(200);
    await share(w.app, alice, id, bob.user.email, "VIEW");
    expect((await binary(as(w.app, bob).get(`/api/documents/${id}/download`))).status).toBe(403);
    await share(w.app, alice, id, bob.user.email, "DOWNLOAD");
    expect((await binary(as(w.app, bob).get(`/api/documents/${id}/download`))).status).toBe(200);
  });

  it("there is no way to reach the original through the view routes (every page is a PNG render)", async () => {
    const w = makeWorld();
    const alice = await signIn(w.app);
    const pdf = await makePdf(2);
    const id = await uploadOk(w.app, alice, pdf, "two.pdf");
    const view = await startView(w.app, alice, id);
    for (const n of [1, 2]) {
      const page = await binary(as(w.app, alice).get(`/api/documents/${id}/views/${view.body.view.id}/pages/${n}`));
      expect(page.status).toBe(200);
      expect(page.headers["content-type"]).toBe("image/png");
      expect(Buffer.from(page.body).includes(Buffer.from("%PDF-"))).toBe(false);
    }
    expect((await as(w.app, alice).get(`/api/documents/${id}/views/${view.body.view.id}/pages/3`)).status).toBe(404);
    expect((await as(w.app, alice).get(`/api/documents/${id}/views/${view.body.view.id}/pages/0`)).status).toBe(404);
  }, 30_000);
});

describe("G4: owner-only sharing; delegated admins; no self grants", () => {
  it("a shared user, even with DOWNLOAD, cannot share, revoke, delete, appoint or read the audit trail (403)", async () => {
    const { w, alice, bob, carol, id } = await scene();
    await share(w.app, alice, id, bob.user.email, "DOWNLOAD");
    await share(w.app, alice, id, carol.user.email, "VIEW");
    expect((await share(w.app, bob, id, carol.user.email, "DOWNLOAD")).status).toBe(403);
    expect((await revoke(w.app, bob, id, carol.user.id)).status).toBe(403);
    expect((await as(w.app, bob).delete(`/api/documents/${id}`)).status).toBe(403);
    expect((await as(w.app, bob).put(`/api/documents/${id}/admins`).send({ email: carol.user.email })).status).toBe(403);
    expect((await as(w.app, bob).get(`/api/documents/${id}/audit`)).status).toBe(403);
    // nothing changed
    expect((await binary(as(w.app, carol).get(`/api/documents/${id}/download`))).status).toBe(403);
    expect((await db.document.findUniqueOrThrow({ where: { id } })).status).toBe("ACTIVE");
  });

  it("nobody can grant themselves access (owner included); the database CHECK is a backstop", async () => {
    const { w, alice, id } = await scene();
    const res = await share(w.app, alice, id, alice.user.email, "DOWNLOAD");
    expect(res.status).toBe(403);
    expect((await auditFor(id)).at(-1)).toMatchObject({ action: "SHARE_SET", outcome: "DENIED", metadata: { reason: "self_grant" } });
    await expect(db.permission.create({ data: { documentId: id, userId: alice.user.id, level: "VIEW", grantedById: alice.user.id } })).rejects.toThrow();
  });

  it("the database refuses a permission row for the owner (defence in depth)", async () => {
    const { w, alice, bob, id } = await scene();
    void w;
    await expect(db.permission.create({ data: { documentId: id, userId: alice.user.id, level: "VIEW", grantedById: bob.user.id } })).rejects.toThrow(/owner/);
  });

  it("only the owner appoints admins, and only users with role ADMIN can be appointed", async () => {
    const { w, alice, bob, id } = await scene();
    const admin = await seedAdmin();
    const adminSession = await signIn(w.app, admin);
    expect((await as(w.app, alice).put(`/api/documents/${id}/admins`).send({ email: bob.user.email })).status).toBe(422); // not an ADMIN
    expect((await as(w.app, alice).put(`/api/documents/${id}/admins`).send({ email: admin.email })).status).toBe(200);
    expect((await as(w.app, alice).put(`/api/documents/${id}/admins`).send({ email: admin.email })).body).toEqual({ changed: false }); // NOOP
    // the appointed admin cannot appoint another, nor remove themselves
    expect((await as(w.app, adminSession).put(`/api/documents/${id}/admins`).send({ email: admin.email })).status).toBe(403);
    expect((await as(w.app, adminSession).delete(`/api/documents/${id}/admins/${admin.id}`)).status).toBe(403);
  });

  it("an admin who is NOT delegated has no access to anything (404), however privileged the role", async () => {
    const { w, id } = await scene();
    const admin = await seedAdmin();
    const s = await signIn(w.app, admin);
    expect((await as(w.app, s).get(`/api/documents/${id}`)).status).toBe(404);
    expect((await as(w.app, s).get("/api/documents")).body.documents).toEqual([]);
    expect((await as(w.app, s).delete(`/api/documents/${id}`)).status).toBe(404);
    expect((await as(w.app, s).get("/api/admin/audit")).status).toBe(200); // the audit log is a separate privilege
  });

  it("a delegated admin can share, revoke, delete and read the trail, but cannot view or download, nor self-grant", async () => {
    const { w, alice, bob, carol, id } = await scene();
    const admin = await seedAdmin();
    const s = await signIn(w.app, admin);
    await as(w.app, alice).put(`/api/documents/${id}/admins`).send({ email: admin.email });

    const meta = await as(w.app, s).get(`/api/documents/${id}`);
    expect(meta.status).toBe(200);
    expect(meta.body.document.access).toMatchObject({ relationship: "admin", canView: false, canDownload: false, canManage: true });
    expect((await as(w.app, s).get("/api/documents")).body.documents.map((d: any) => d.id)).toEqual([id]);

    expect((await binary(as(w.app, s).get(`/api/documents/${id}/download`))).status).toBe(403);
    expect((await startView(w.app, s, id)).status).toBe(403);
    expect((await share(w.app, s, id, admin.email, "DOWNLOAD")).status).toBe(403); // self-grant

    expect((await share(w.app, s, id, bob.user.email, "DOWNLOAD")).body).toEqual({ changed: true, level: "DOWNLOAD" });
    expect((await binary(as(w.app, bob).get(`/api/documents/${id}/download`))).status).toBe(200);
    expect((await revoke(w.app, s, id, bob.user.id)).body).toEqual({ changed: true });
    expect((await binary(as(w.app, bob).get(`/api/documents/${id}/download`))).status).toBe(404);
    expect((await as(w.app, s).get(`/api/documents/${id}/audit`)).status).toBe(200);

    // The audit entries name the delegated admin as the actor.
    const trail = await auditFor(id);
    expect(trail.find((e) => e.action === "SHARE_SET" && e.outcome === "SUCCESS" && e.actorId === admin.id)?.metadata.as).toBe("admin");

    expect((await as(w.app, s).delete(`/api/documents/${id}`)).status).toBe(200);
    void carol;
  });

  it("removing the delegation, or demoting the user, ends the admin's powers immediately", async () => {
    const { w, alice, id } = await scene();
    const admin = await seedAdmin();
    const s = await signIn(w.app, admin);
    await as(w.app, alice).put(`/api/documents/${id}/admins`).send({ email: admin.email });
    expect((await as(w.app, s).get(`/api/documents/${id}`)).status).toBe(200);

    await (await owner()).query(`UPDATE users SET role = 'USER' WHERE id = $1`, [admin.id]); // demoted
    expect((await as(w.app, s).get(`/api/documents/${id}`)).status).toBe(404);
    await (await owner()).query(`UPDATE users SET role = 'ADMIN' WHERE id = $1`, [admin.id]);
    expect((await as(w.app, s).get(`/api/documents/${id}`)).status).toBe(200);

    expect((await as(w.app, alice).delete(`/api/documents/${id}/admins/${admin.id}`)).body).toEqual({ changed: true });
    expect((await as(w.app, s).get(`/api/documents/${id}`)).status).toBe(404);
  });

  it("the database refuses to appoint a non-ADMIN or the owner as document admin", async () => {
    const { alice, bob, id } = await scene();
    await expect(db.documentAdmin.create({ data: { documentId: id, adminId: bob.user.id } })).rejects.toThrow(/ADMIN/);
    await (await owner()).query(`UPDATE users SET role = 'ADMIN' WHERE id = $1`, [alice.user.id]);
    await expect(db.documentAdmin.create({ data: { documentId: id, adminId: alice.user.id } })).rejects.toThrow(/owner/);
  });

  it("sharing validates the recipient: unknown, disabled, and owner are refused and audited", async () => {
    const { w, alice, bob, id } = await scene();
    expect((await share(w.app, alice, id, "nobody@auth-test.local", "VIEW")).status).toBe(404);
    await (await owner()).query(`UPDATE users SET status = 'DISABLED' WHERE id = $1`, [bob.user.id]);
    expect((await share(w.app, alice, id, bob.user.email, "VIEW")).status).toBe(422);
    const reasons = (await auditFor(id)).filter((e) => e.outcome === "DENIED").map((e) => e.metadata.reason);
    expect(reasons).toEqual(["unknown_recipient", "recipient_disabled"]);
  });

  it("rejects malformed share bodies (extra fields, bad level) with 400", async () => {
    const { w, alice, bob, id } = await scene();
    for (const body of [{ email: bob.user.email, level: "ADMIN" }, { email: "x", level: "VIEW" }, { email: bob.user.email, level: "VIEW", userId: alice.user.id }, {}]) {
      expect((await as(w.app, alice).put(`/api/documents/${id}/permissions`).send(body)).status).toBe(400);
    }
  });
});
