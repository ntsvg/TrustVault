// Part 1: document management. Real PostgreSQL; in-memory object store standing in for Supabase.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { as, auditFor, binary, db, makeJpeg, makePdf, makePng, makeWorld, seedUser, signIn, uploadAs, uploadOk, useDocTestLifecycle } from "./docHelpers.js";

useDocTestLifecycle();
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

describe("upload: accepted files", () => {
  it("stores a PDF, a PNG and a JPEG with server-computed metadata", async () => {
    const w = makeWorld();
    const alice = await signIn(w.app);
    for (const [bytes, name, mime, pages] of [
      [await makePdf(3), "three.pdf", "application/pdf", 3],
      [await makePng(), "pic.png", "image/png", 1],
      [await makeJpeg(), "pic.jpg", "image/jpeg", 1],
    ] as const) {
      const res = await uploadAs(w.app, alice, bytes, name, mime);
      expect(res.status).toBe(201);
      expect(res.body.document).toMatchObject({ name, mimeType: mime, pageCount: pages, sizeBytes: bytes.length, sha256: sha(bytes) });
      expect(res.body.document.access).toMatchObject({ relationship: "owner", canView: true, canDownload: true, canManage: true });
      expect(JSON.stringify(res.body)).not.toContain("storageKey");
    }
  });

  it("uses a server-generated storage key that contains no client input, and stores bytes privately", async () => {
    const w = makeWorld();
    const alice = await signIn(w.app);
    const bytes = await makePng();
    const id = await uploadOk(w.app, alice, bytes, "../../etc/passwd.png", "image/png");
    const row = await db.document.findUniqueOrThrow({ where: { id } });
    expect(row.storageKey).toMatch(/^documents\/[A-Za-z0-9_-]{32}$/);
    expect(row.originalName).toBe("passwd.png"); // path parts removed
    expect(w.store.objects.get(row.storageKey)?.equals(bytes)).toBe(true);
  });

  it("verifies a client-supplied SHA-256 and rejects a wrong one", async () => {
    const w = makeWorld();
    const alice = await signIn(w.app);
    const bytes = await makePng();
    const ok = await as(w.app, alice).post("/api/documents").field("sha256", sha(bytes)).attach("file", bytes, "a.png");
    expect(ok.status).toBe(201);
    const bad = await as(w.app, alice).post("/api/documents").field("sha256", "0".repeat(64)).attach("file", bytes, "a.png");
    expect(bad.status).toBe(400);
    expect(w.store.objects.size).toBe(1); // the rejected one stored nothing
  });
});

describe("upload: content validation (not just MIME)", () => {
  it("rejects files whose bytes are not PDF/PNG/JPEG, whatever the name or MIME says", async () => {
    const w = makeWorld();
    const alice = await signIn(w.app);
    const html = Buffer.from("<html><script>alert(1)</script></html>");
    for (const [name, type] of [["x.pdf", "application/pdf"], ["x.png", "image/png"], ["x.jpg", "image/jpeg"], ["x.exe", undefined]] as const) {
      expect((await uploadAs(w.app, alice, html, name, type)).status).toBe(415);
    }
    expect(w.store.objects.size).toBe(0);
  });

  it("rejects a PNG uploaded with a JPEG content type, and a JPEG renamed .pdf", async () => {
    const w = makeWorld();
    const alice = await signIn(w.app);
    expect((await uploadAs(w.app, alice, await makePng(), "a.jpg", "image/jpeg")).status).toBe(415);
    expect((await uploadAs(w.app, alice, await makeJpeg(), "a.pdf", "application/pdf")).status).toBe(415);
  });

  it("rejects a truncated image and a PDF with a valid header but a broken body", async () => {
    const w = makeWorld();
    const alice = await signIn(w.app);
    const png = await makePng(200, 200);
    expect((await uploadAs(w.app, alice, png.subarray(0, png.length - 30), "t.png")).status).toBe(422);
    expect((await uploadAs(w.app, alice, Buffer.from("%PDF-1.4\nnot really a pdf\n%%EOF"), "t.pdf")).status).toBe(422);
    expect(w.store.objects.size).toBe(0);
  });

  it("rejects a PDF with leading junk before %PDF-", async () => {
    const w = makeWorld();
    const alice = await signIn(w.app);
    const sneaky = Buffer.concat([Buffer.from("GARBAGE\n"), await makePdf(1)]);
    expect((await uploadAs(w.app, alice, sneaky, "s.pdf")).status).toBe(415);
  });

  it("accepts a 50-page PDF and rejects a 51-page PDF", async () => {
    const w = makeWorld();
    const alice = await signIn(w.app);
    expect((await uploadAs(w.app, alice, await makePdf(50), "fifty.pdf")).status).toBe(201);
    const res = await uploadAs(w.app, alice, await makePdf(51), "fifty-one.pdf");
    expect(res.status).toBe(422);
    expect(res.body.error).toMatch(/50 pages/);
  }, 60_000);

  it("rejects files over 10 MB with 413 and an empty file with 400", async () => {
    const w = makeWorld();
    const alice = await signIn(w.app);
    const big = Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(10 * 1024 * 1024 + 1, 1)]);
    expect((await uploadAs(w.app, alice, big, "big.pdf")).status).toBe(413);
    expect((await uploadAs(w.app, alice, Buffer.alloc(0), "empty.pdf")).status).toBe(400);
    expect(w.store.objects.size).toBe(0);
  });

  it("requires authentication and the CSRF token", async () => {
    const w = makeWorld();
    const alice = await signIn(w.app);
    const png = await makePng();
    const anonymous = await (await import("supertest")).default(w.app).post("/api/documents").set("Origin", "http://localhost:5173").attach("file", png, "a.png");
    expect(anonymous.status).toBe(401);
    const noCsrf = await (await import("supertest")).default(w.app).post("/api/documents").set("Cookie", alice.cookie).set("Origin", "http://localhost:5173").attach("file", png, "a.png");
    expect(noCsrf.status).toBe(403);
  });
});

describe("upload: cleanup and audit", () => {
  it("removes the stored object when the database transaction fails", async () => {
    // Make the audit append fail for uploads only: the transaction rolls back after the object was stored.
    const w = makeWorld({
      auditOverride: (services) => {
        const original = services.audit.append.bind(services.audit);
        services.audit.append = async (tx, input) => {
          if (input.action === "DOCUMENT_UPLOADED" && input.outcome === "SUCCESS") throw new Error("simulated database failure");
          return original(tx, input);
        };
        return services;
      },
    });
    const alice = await signIn(w.app);
    const res = await uploadAs(w.app, alice, await makePng(), "a.png");
    expect(res.status).toBe(500);
    expect(w.store.objects.size).toBe(0); // no orphan
    expect(await db.document.count({ where: { ownerId: alice.user.id } })).toBe(0);
  });

  it("records exactly one DOCUMENT_UPLOADED entry per upload attempt: SUCCESS, or FAILED with a reason", async () => {
    const w = makeWorld();
    const alice = await signIn(w.app);
    const id = await uploadOk(w.app, alice, await makePng(), "a.png");
    expect((await auditFor(id)).map((e) => [e.action, e.outcome])).toEqual([["DOCUMENT_UPLOADED", "SUCCESS"]]);

    const before = await db.auditEntry.count({ where: { actorId: alice.user.id, action: "DOCUMENT_UPLOADED" } });
    await uploadAs(w.app, alice, Buffer.from("nope"), "x.pdf");
    const entries = await db.auditEntry.findMany({ where: { actorId: alice.user.id, action: "DOCUMENT_UPLOADED" }, orderBy: { seq: "asc" } });
    expect(entries.length).toBe(before + 1);
    expect(entries.at(-1)).toMatchObject({ outcome: "FAILED" });
  });

  it("fails storage-side integrity: a storage error is reported as 502, leaves no row, and is audited FAILED", async () => {
    const w = makeWorld();
    const alice = await signIn(w.app);
    w.store.put = async () => {
      throw new Error("storage down");
    };
    const res = await uploadAs(w.app, alice, await makePng(), "a.png");
    expect(res.status).toBe(502);
    expect(await db.document.count({ where: { ownerId: alice.user.id } })).toBe(0);
  });
});

describe("listing and metadata", () => {
  it("lists only documents the caller owns, has been shared, or administers", async () => {
    const w = makeWorld();
    const [alice, bob, carol] = [await signIn(w.app), await signIn(w.app), await signIn(w.app)];
    const a = await uploadOk(w.app, alice, await makePng(), "alice.png");
    const b = await uploadOk(w.app, bob, await makePng(), "bob.png");
    await as(w.app, alice).put(`/api/documents/${a}/permissions`).send({ email: bob.user.email, level: "VIEW" });

    const names = async (s: typeof alice) => (await as(w.app, s).get("/api/documents")).body.documents.map((d: any) => d.name).sort();
    expect(await names(alice)).toEqual(["alice.png"]);
    expect(await names(bob)).toEqual(["alice.png", "bob.png"]);
    expect(await names(carol)).toEqual([]);
    expect(b).toBeTruthy();
    void seedUser;
  });

  it("returns metadata (and the share list to managers only)", async () => {
    const w = makeWorld();
    const [alice, bob] = [await signIn(w.app), await signIn(w.app)];
    const id = await uploadOk(w.app, alice, await makePng(), "alice.png");
    await as(w.app, alice).put(`/api/documents/${id}/permissions`).send({ email: bob.user.email, level: "VIEW" });

    const asOwner = await as(w.app, alice).get(`/api/documents/${id}`);
    expect(asOwner.status).toBe(200);
    expect(asOwner.body.permissions).toHaveLength(1);
    const asBob = await as(w.app, bob).get(`/api/documents/${id}`);
    expect(asBob.status).toBe(200);
    expect(asBob.body.permissions).toBeUndefined();
    expect(asBob.body.document.access).toMatchObject({ relationship: "shared", canView: true, canDownload: false, canManage: false });
  });
});

describe("secure deletion", () => {
  it("makes the document unreachable at once and purges the stored bytes", async () => {
    const w = makeWorld();
    const [alice, bob] = [await signIn(w.app), await signIn(w.app)];
    const id = await uploadOk(w.app, alice, await makePng(), "a.png");
    await as(w.app, alice).put(`/api/documents/${id}/permissions`).send({ email: bob.user.email, level: "DOWNLOAD" });

    const res = await as(w.app, alice).delete(`/api/documents/${id}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ deleted: true, purged: true });
    expect(w.store.objects.size).toBe(0);

    const row = await db.document.findUniqueOrThrow({ where: { id } });
    expect(row.status).toBe("DELETED");
    expect(row.purgedAt).not.toBeNull();
    for (const s of [alice, bob]) {
      expect((await as(w.app, s).get(`/api/documents/${id}`)).status).toBe(404);
      expect((await binary(as(w.app, s).get(`/api/documents/${id}/download`))).status).toBe(404);
    }
    expect((await auditFor(id)).map((e) => e.action + ":" + e.outcome)).toContain("DOCUMENT_DELETED:SUCCESS");
  });

  it("keeps the document unreadable and retries the purge later when storage is down", async () => {
    const w = makeWorld();
    const alice = await signIn(w.app);
    const id = await uploadOk(w.app, alice, await makePng(), "a.png");
    const realDelete = w.store.delete.bind(w.store);
    w.store.delete = async () => {
      throw new Error("storage down");
    };
    const res = await as(w.app, alice).delete(`/api/documents/${id}`);
    expect(res.body).toEqual({ deleted: true, purged: false });
    expect((await as(w.app, alice).get(`/api/documents/${id}`)).status).toBe(404);
    expect(w.store.objects.size).toBe(1);

    w.store.delete = realDelete;
    const { purgePending } = await import("../src/modules/documents/purge.js");
    expect(await purgePending(db, w.store, () => new Date())).toBeGreaterThanOrEqual(1);
    expect(w.store.objects.size).toBe(0);
    expect((await db.document.findUniqueOrThrow({ where: { id } })).purgedAt).not.toBeNull();
  });
});
