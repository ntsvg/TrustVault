// G5: a tamper-evident, complete audit trail. Chain, triggers, verification and anchors run on real PostgreSQL.
import { mkdtemp, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AnchorExistsError, FileAnchorStore, MemoryAnchorStore } from "../src/audit/anchors.js";
import { GENESIS_HASH, canonicalJson, computeHash, type AuditRecord, type JsonValue } from "../src/audit/canonical.js";
import { verifyChain, type ReadEntries } from "../src/audit/verify.js";
import { as, binary, db, makePng, makeWorld, owner, revoke, seedAdmin, seedUser, share, signIn, startView, uploadOk, useDocTestLifecycle } from "./docHelpers.js";
import { appUrl, connect, validEnv } from "./helpers.js";
import { loginRequest, post, registerBody } from "./auditHelpers.js";

useDocTestLifecycle();
const key = Buffer.from(validEnv.AUDIT_HMAC_KEY!, "base64");
const keys = new Map([[validEnv.AUDIT_KEY_ID!, key]]);

type Row = AuditRecord & { hash: string };
async function loadChain(): Promise<Row[]> {
  const rows = await db.auditEntry.findMany({ orderBy: { seq: "asc" } });
  return rows.map((r) => ({ ...r, metadata: r.metadata as JsonValue }));
}
const readFrom = (rows: Row[]): ReadEntries => async (after, limit) => rows.filter((r) => r.seq > after).slice(0, limit);
const headOf = (rows: Row[]) => async () => (rows.length ? { seq: rows.at(-1)!.seq, hash: rows.at(-1)!.hash } : { seq: 0n, hash: GENESIS_HASH });
const check = (rows: Row[], head = headOf(rows)) => verifyChain({ read: readFrom(rows), readHead: head, keys });

// Rewrites rows[from..] consistently, as an attacker holding the HMAC key would.
function rewriteWithKey(rows: Row[], from: number, change: (r: Row) => void): Row[] {
  const copy = rows.map((r) => ({ ...r }));
  change(copy[from]!);
  for (let i = from; i < copy.length; i += 1) {
    if (i > 0) copy[i]!.prevHash = copy[i - 1]!.hash;
    copy[i]!.hash = computeHash(key, copy[i]!);
  }
  return copy;
}

describe("canonical form and HMAC", () => {
  const base: AuditRecord = {
    seq: 1n, occurredAt: new Date("2026-12-09T10:00:00.000Z"), actorId: null, action: "LOGIN", outcome: "SUCCESS",
    documentId: null, targetUserId: null, ip: null, metadata: { b: 1, a: [true, null, "x"] }, keyId: "test", prevHash: GENESIS_HASH,
  };
  it("is independent of key order and deterministic", () => {
    expect(canonicalJson({ b: 1, a: { d: 1, c: 2 } })).toBe(canonicalJson({ a: { c: 2, d: 1 }, b: 1 }));
    expect(computeHash(key, base)).toBe(computeHash(key, { ...base, metadata: { a: [true, null, "x"], b: 1 } }));
  });
  it("changes if ANY field changes", () => {
    const h = computeHash(key, base);
    const variants: Partial<AuditRecord>[] = [
      { seq: 2n }, { occurredAt: new Date("2026-12-09T10:00:00.001Z") }, { actorId: "00000000-0000-0000-0000-000000000001" },
      { action: "LOGOUT" }, { outcome: "DENIED" }, { documentId: "00000000-0000-0000-0000-000000000002" },
      { targetUserId: "00000000-0000-0000-0000-000000000003" }, { ip: "1.2.3.4" }, { metadata: { a: [true, null, "y"], b: 1 } },
      { keyId: "other" }, { prevHash: "1".repeat(64) },
    ];
    for (const v of variants) expect(computeHash(key, { ...base, ...v })).not.toBe(h);
    expect(computeHash(Buffer.alloc(32, 9), base)).not.toBe(h); // a different key gives a different hash
  });
  it("refuses floats and non-JSON metadata", () => {
    expect(() => canonicalJson({ a: 1.5 })).toThrow();
    expect(() => canonicalJson({ a: undefined } as never)).toThrow(); // undefined is not JSON
    expect(() => canonicalJson(Number.MAX_SAFE_INTEGER + 2)).toThrow();
  });
});

describe("append-only chain in PostgreSQL", () => {
  it("concurrent appends get distinct, contiguous sequence numbers and a valid chain", async () => {
    const w = makeWorld();
    const before = (await db.auditHead.findUniqueOrThrow({ where: { id: 1 } })).seq;
    await Promise.all(
      Array.from({ length: 24 }, (_, i) => db.$transaction((tx) => w.audit.audit.append(tx, { actorId: null, action: "LOGIN", outcome: "NOOP", metadata: { i } }))),
    );
    const added = await db.auditEntry.findMany({ where: { seq: { gt: before } }, orderBy: { seq: "asc" } });
    expect(added.length).toBeGreaterThanOrEqual(24);
    added.forEach((e, i) => expect(e.seq).toBe(before + 1n + BigInt(i)));
    expect((await w.audit.check()).chain.ok).toBe(true);
  });

  it("a rolled-back transaction leaves no entry and no gap", async () => {
    const w = makeWorld();
    const head = await db.auditHead.findUniqueOrThrow({ where: { id: 1 } });
    await expect(
      db.$transaction(async (tx) => {
        await w.audit.audit.append(tx, { actorId: null, action: "LOGIN", outcome: "NOOP" });
        throw new Error("rollback");
      }),
    ).rejects.toThrow("rollback");
    expect(await db.auditHead.findUniqueOrThrow({ where: { id: 1 } })).toEqual(head);
    expect((await w.audit.check()).ok).toBe(true);
  });

  it("the runtime role cannot UPDATE, DELETE or TRUNCATE audit entries, nor touch the head", async () => {
    const app = await connect(appUrl);
    try {
      await expect(app.query(`UPDATE audit_entry SET outcome = 'SUCCESS'`)).rejects.toThrow();
      await expect(app.query(`DELETE FROM audit_entry`)).rejects.toThrow();
      await expect(app.query(`TRUNCATE audit_entry`)).rejects.toThrow();
      await expect(app.query(`UPDATE audit_head SET seq = 0, hash = '${"0".repeat(64)}'`)).rejects.toThrow(/permission denied/);
    } finally {
      await app.end();
    }
  });

  it("even the table OWNER cannot update or delete (triggers), without deliberately disabling them", async () => {
    const o = await owner();
    await expect(o.query(`UPDATE audit_entry SET outcome = 'SUCCESS' WHERE seq = (SELECT max(seq) FROM audit_entry)`)).rejects.toThrow(/append-only/);
    await expect(o.query(`DELETE FROM audit_entry WHERE seq = (SELECT max(seq) FROM audit_entry)`)).rejects.toThrow(/append-only/);
  });

  it("the database refuses an entry that does not continue the chain", async () => {
    const app = await connect(appUrl);
    try {
      const head = await db.auditHead.findUniqueOrThrow({ where: { id: 1 } });
      const insert = (seq: bigint, prev: string) =>
        app.query(
          `INSERT INTO audit_entry (seq, "occurredAt", action, outcome, metadata, "keyId", "prevHash", hash) VALUES ($1, now(), 'LOGIN', 'NOOP', '{}', 'x', $2, $3)`,
          [seq.toString(), prev, "a".repeat(64)],
        );
      await expect(insert(head.seq + 2n, head.hash)).rejects.toThrow(/does not continue the chain/); // gap
      await expect(insert(head.seq + 1n, "b".repeat(64))).rejects.toThrow(/does not continue the chain/); // wrong prevHash
      await expect(insert(head.seq, head.hash)).rejects.toThrow(); // duplicate seq
    } finally {
      await app.end();
    }
  });
});

describe("verification detects tampering", () => {
  it("passes on the real chain", async () => {
    const rows = await loadChain();
    expect(rows.length).toBeGreaterThan(0);
    expect(await check(rows)).toMatchObject({ ok: true, entries: rows.length });
    expect(rows[0]!.prevHash).toBe(GENESIS_HASH);
  });

  it("detects an edited field, a deleted entry, a reordered pair, a duplicated entry, and an unknown key", async () => {
    const rows = await loadChain();
    const mid = Math.floor(rows.length / 2);

    const edited = rows.map((r) => ({ ...r }));
    edited[mid]!.outcome = edited[mid]!.outcome === "SUCCESS" ? "DENIED" : "SUCCESS";
    expect(await check(edited)).toMatchObject({ ok: false, problem: { seq: rows[mid]!.seq.toString(), reason: expect.stringMatching(/hash does not match/) } });

    const metadataEdited = rows.map((r) => ({ ...r }));
    metadataEdited[mid]!.metadata = { forged: true };
    expect((await check(metadataEdited)).ok).toBe(false);

    const deleted = rows.filter((_, i) => i !== mid);
    expect(await check(deleted, headOf(rows))).toMatchObject({ ok: false, problem: { reason: expect.stringMatching(/sequence gap/) } });

    const swapped = rows.map((r) => ({ ...r }));
    [swapped[mid], swapped[mid + 1]] = [swapped[mid + 1]!, swapped[mid]!];
    expect((await check(swapped)).ok).toBe(false);

    const duplicated = [...rows.slice(0, mid + 1), rows[mid]!, ...rows.slice(mid + 1)];
    expect((await check(duplicated, headOf(rows))).ok).toBe(false);

    const foreignKey = rows.map((r) => ({ ...r }));
    foreignKey[mid]!.keyId = "unknown";
    expect(await check(foreignKey)).toMatchObject({ ok: false, problem: { reason: expect.stringMatching(/unknown key/) } });
  });

  it("detects truncation of the tail (head no longer matches) and a tampered head", async () => {
    const rows = await loadChain();
    expect(await check(rows.slice(0, -3), headOf(rows))).toMatchObject({ ok: false, problem: { reason: expect.stringMatching(/audit_head does not match/) } });
    expect((await check(rows, async () => ({ seq: rows.at(-1)!.seq, hash: "c".repeat(64) }))).ok).toBe(false);
  });

  it("a wrong HMAC key (an attacker without the key) cannot produce a chain that verifies", async () => {
    const rows = await loadChain();
    const forged = rows.map((r) => ({ ...r }));
    forged[forged.length - 1]!.metadata = { forged: true };
    forged[forged.length - 1]!.hash = computeHash(Buffer.alloc(32, 7), forged[forged.length - 1]!);
    expect((await check(forged, headOf(forged))).ok).toBe(false);
  });

  it("detects a REAL change made in the database by someone who disables the triggers (and recovers after restore)", async () => {
    const w = makeWorld();
    const o = await owner();
    const target = (await o.query(`SELECT seq::text, metadata FROM audit_entry ORDER BY seq DESC OFFSET 1 LIMIT 1`)).rows[0] as { seq: string; metadata: unknown };
    try {
      await o.query(`ALTER TABLE audit_entry DISABLE TRIGGER USER`);
      await o.query(`UPDATE audit_entry SET metadata = '{"tampered": true}' WHERE seq = $1`, [target.seq]);
      await o.query(`ALTER TABLE audit_entry ENABLE TRIGGER USER`);
      const report = await w.audit.check();
      expect(report.ok).toBe(false);
      expect(report.chain.problem?.seq).toBe(target.seq);
    } finally {
      await o.query(`ALTER TABLE audit_entry DISABLE TRIGGER USER`);
      await o.query(`UPDATE audit_entry SET metadata = $2 WHERE seq = $1`, [target.seq, JSON.stringify(target.metadata)]);
      await o.query(`ALTER TABLE audit_entry ENABLE TRIGGER USER`);
    }
    expect((await w.audit.check()).chain.ok).toBe(true);
  });
});

describe("external anchors", () => {
  it("anchors the head, verifies, and does not re-anchor when only the anchoring itself is new", async () => {
    const w = makeWorld();
    expect(await w.audit.anchors.anchorIfNeeded()).toBe(true);
    expect(await w.audit.anchors.anchorIfNeeded()).toBe(false); // no loop
    expect(await w.audit.anchors.anchorIfNeeded()).toBe(false);
    const report = await w.audit.check();
    expect(report.anchors).toMatchObject({ ok: true, anchors: 1 });
    expect(report.ok).toBe(true);
    const anchor = [...w.anchorStore.items.values()][0]!;
    expect(anchor.sig).toMatch(/^[0-9a-f]{64}$/);
    // A real action makes the next scheduler tick anchor again.
    await seedUser();
    const alice = await signIn(w.app);
    await uploadOk(w.app, alice, await makePng(), "a.png");
    expect(await w.audit.anchors.anchorIfNeeded()).toBe(true);
    expect((await w.audit.check()).anchors.anchors).toBe(2);
  });

  it("anchors are write-once", async () => {
    const store = new MemoryAnchorStore();
    const a = { seq: "5", hash: "a".repeat(64), keyId: "test", anchoredAt: "2026-12-09T00:00:00.000Z", sig: "s" };
    await store.put(a);
    await expect(store.put({ ...a, hash: "b".repeat(64) })).rejects.toBeInstanceOf(AnchorExistsError);
    const dir = await mkdtemp(join(tmpdir(), "anchors-"));
    const files = new FileAnchorStore(dir);
    await files.put(a);
    await expect(files.put({ ...a, hash: "b".repeat(64) })).rejects.toBeInstanceOf(AnchorExistsError);
    expect(await files.list()).toEqual([a]);
    await writeFile(join(dir, "000000000009.json"), "{not json");
    expect((await files.list()).some((x) => (x as { unreadable?: string }).unreadable)).toBe(true);
    expect(await readdir(dir)).toHaveLength(2);
  });

  it("detects a forged anchor, a deleted anchor, and a malformed one", async () => {
    const w = makeWorld();
    await w.audit.anchors.create(null);
    expect((await w.audit.anchors.verify()).ok).toBe(true);

    const [anchor] = [...w.anchorStore.items.values()];
    w.anchorStore.items.set(anchor!.seq, { ...anchor!, hash: "d".repeat(64) });
    expect((await w.audit.anchors.verify()).problems.join()).toMatch(/signature invalid/);

    w.anchorStore.items.clear();
    expect((await w.audit.anchors.verify()).problems.join()).toMatch(/missing from the anchor store/);

    w.anchorStore.items.set("1", { seq: "1" } as never);
    expect((await w.audit.anchors.verify()).problems.join()).toMatch(/malformed/);
  });

  it("an attacker who HAS the key and rewrites the whole chain passes chain verification but is caught by the anchor", async () => {
    const w = makeWorld();
    await w.audit.anchors.create(null);
    const [anchor] = [...w.anchorStore.items.values()];
    const rows = await loadChain();
    const at = rows.findIndex((r) => r.seq === BigInt(anchor!.seq));

    // Rewrite an early entry and recompute every hash after it with the stolen key.
    const rewritten = rewriteWithKey(rows, Math.max(1, at - 5), (r) => (r.metadata = { history: "rewritten" }));
    expect((await check(rewritten)).ok).toBe(true); // the chain alone is fooled
    expect(rewritten[at]!.hash).not.toBe(anchor!.hash); // the external anchor is not
  });

  it("detects a real rewrite of the anchored head made directly in the database", async () => {
    const w = makeWorld();
    const o = await owner();
    await w.audit.anchors.create(null); // anchors the head at this moment
    const anchored = [...w.anchorStore.items.values()].at(-1)!;
    // Wait: anchoring appended its own entry, so the head is now anchored+1. Rewrite the ANCHORED entry and everything after.
    const rows = await loadChain();
    const from = rows.findIndex((r) => r.seq === BigInt(anchored.seq));
    const rewritten = rewriteWithKey(rows, from, (r) => (r.metadata = { ...(r.metadata as object), rewritten: true }));
    const originals = rows.slice(from);
    try {
      await o.query(`ALTER TABLE audit_entry DISABLE TRIGGER USER`);
      for (const r of rewritten.slice(from)) {
        await o.query(`UPDATE audit_entry SET metadata = $2, "prevHash" = $3, hash = $4 WHERE seq = $1`, [r.seq.toString(), JSON.stringify(r.metadata), r.prevHash, r.hash]);
      }
      await o.query(`UPDATE audit_head SET hash = $1 WHERE id = 1`, [rewritten.at(-1)!.hash]);
      await o.query(`ALTER TABLE audit_entry ENABLE TRIGGER USER`);

      const report = await w.audit.check();
      expect(report.chain.ok).toBe(true); // consistent rewrite: the chain cannot tell
      expect(report.anchors.ok).toBe(false);
      expect(report.anchors.problems.join()).toMatch(/chain rewritten/);
      expect(report.ok).toBe(false);
    } finally {
      await o.query(`ALTER TABLE audit_entry DISABLE TRIGGER USER`);
      for (const r of originals) {
        await o.query(`UPDATE audit_entry SET metadata = $2, "prevHash" = $3, hash = $4 WHERE seq = $1`, [r.seq.toString(), JSON.stringify(r.metadata), r.prevHash, r.hash]);
      }
      await o.query(`UPDATE audit_head SET hash = $1 WHERE id = 1`, [originals.at(-1)!.hash]);
      await o.query(`ALTER TABLE audit_entry ENABLE TRIGGER USER`);
    }
    expect((await w.audit.check()).chain.ok).toBe(true);
  }, 60_000);
});

describe("admin audit endpoints", () => {
  it("non-admins are refused and the refusal is audited; admins can read, verify and anchor", async () => {
    const w = makeWorld();
    const user = await signIn(w.app);
    const admin = await signIn(w.app, await seedAdmin());
    expect((await as(w.app, user).get("/api/admin/audit")).status).toBe(403);
    expect((await as(w.app, user).post("/api/admin/audit/verify").send({})).status).toBe(403);
    expect((await as(w.app, user).post("/api/admin/audit/anchors").send({})).status).toBe(403);
    const denied = await db.auditEntry.findMany({ where: { actorId: user.user.id, outcome: "DENIED" }, orderBy: { seq: "asc" } });
    expect(denied.map((d) => d.action)).toEqual(["AUDIT_READ", "AUDIT_VERIFIED", "AUDIT_ANCHORED"]);

    const page = await as(w.app, admin).get("/api/admin/audit?limit=5");
    expect(page.status).toBe(200);
    expect(page.body.entries).toHaveLength(5);
    const older = await as(w.app, admin).get(`/api/admin/audit?limit=5&before=${page.body.entries.at(-1).seq}`);
    expect(BigInt(older.body.entries[0].seq)).toBeLessThan(BigInt(page.body.entries.at(-1).seq));

    const verify = await as(w.app, admin).post("/api/admin/audit/verify").send({});
    expect(verify.status).toBe(200);
    expect(verify.body).toMatchObject({ ok: true, chain: { ok: true } });
    const entry = await db.auditEntry.findFirstOrThrow({ where: { action: "AUDIT_VERIFIED", actorId: admin.user.id }, orderBy: { seq: "desc" } });
    expect(entry.outcome).toBe("SUCCESS");

    const anchored = await as(w.app, admin).post("/api/admin/audit/anchors").send({});
    expect(anchored.status).toBe(201);
    // Anchoring is itself an audited entry, so the head moved and a second anchor is a new one.
    expect((await as(w.app, admin).post("/api/admin/audit/anchors").send({})).status).toBe(201);
    expect((await w.audit.check()).anchors).toMatchObject({ ok: true, anchors: 2 });
  });

  it("verify answers 409 and records FAILED when the chain is broken", async () => {
    const w = makeWorld();
    const admin = await signIn(w.app, await seedAdmin());
    const o = await owner();
    const target = (await o.query(`SELECT seq::text, metadata FROM audit_entry ORDER BY seq DESC OFFSET 2 LIMIT 1`)).rows[0] as { seq: string; metadata: unknown };
    try {
      await o.query(`ALTER TABLE audit_entry DISABLE TRIGGER USER`);
      await o.query(`UPDATE audit_entry SET metadata = '{"x": 1}' WHERE seq = $1`, [target.seq]);
      await o.query(`ALTER TABLE audit_entry ENABLE TRIGGER USER`);
      const res = await as(w.app, admin).post("/api/admin/audit/verify").send({});
      expect(res.status).toBe(409);
      expect(res.body.chain.problem.seq).toBe(target.seq);
    } finally {
      await o.query(`ALTER TABLE audit_entry DISABLE TRIGGER USER`);
      await o.query(`UPDATE audit_entry SET metadata = $2 WHERE seq = $1`, [target.seq, JSON.stringify(target.metadata)]);
      await o.query(`ALTER TABLE audit_entry ENABLE TRIGGER USER`);
    }
    expect((await db.auditEntry.findFirstOrThrow({ where: { action: "AUDIT_VERIFIED", actorId: admin.user.id }, orderBy: { seq: "desc" } })).outcome).toBe("FAILED");
  });
});

// ---- completeness: every security action leaves exactly one entry ----------------------------------

async function entriesSince(seq: bigint) {
  return (await db.auditEntry.findMany({ where: { seq: { gt: seq } }, orderBy: { seq: "asc" } })).map((e) => `${e.action}:${e.outcome}`);
}
const headSeq = async () => (await db.auditHead.findUniqueOrThrow({ where: { id: 1 } })).seq;
async function once(action: () => Promise<unknown>): Promise<string[]> {
  const before = await headSeq();
  await action();
  return entriesSince(before);
}

describe("G5: exactly one audit entry per security action", () => {
  it("authentication events", async () => {
    const w = makeWorld();
    const body = registerBody();
    expect(await once(() => post(w.app, "/api/auth/register").send(body))).toEqual(["USER_REGISTERED:SUCCESS"]);
    expect(await once(() => post(w.app, "/api/auth/register").send(body))).toEqual(["USER_REGISTERED:DENIED"]);
    expect(await once(() => loginRequest(w.app, body.email, "wrong password!!"))).toEqual(["LOGIN:DENIED"]);
    expect(await once(() => loginRequest(w.app, "nobody@auth-test.local", "wrong password!!"))).toEqual(["LOGIN:DENIED"]);
    let session!: Awaited<ReturnType<typeof signIn>>;
    expect(await once(async () => (session = await signIn(w.app, { ...(await seedUser()) })))).toEqual(["LOGIN:SUCCESS"]);
    expect(await once(() => as(w.app, session).post("/api/auth/logout").send({}))).toEqual(["LOGOUT:SUCCESS"]);
    const again = await signIn(w.app, session.user);
    expect(await once(() => as(w.app, again).post("/api/auth/logout-all").send({}))).toEqual(["LOGOUT:SUCCESS"]);
    const disabled = await seedUser({ status: "DISABLED" });
    expect(await once(() => loginRequest(w.app, disabled.email, disabled.password))).toEqual(["LOGIN:DENIED"]);
    const last = await db.auditEntry.findFirstOrThrow({ where: { action: "LOGIN", outcome: "DENIED" }, orderBy: { seq: "desc" } });
    expect(last.metadata).toEqual({ reason: "account_disabled" });
    expect(last.actorId).toBe(disabled.id);
  });

  it("every document action, with the right outcome, actor, target and document", async () => {
    const w = makeWorld();
    const [alice, bob, carol] = [await signIn(w.app), await signIn(w.app), await signIn(w.app)];
    const admin = await seedAdmin();
    const adminSession = await signIn(w.app, admin);
    let id = "";
    expect(await once(async () => (id = await uploadOk(w.app, alice, await makePng(), "a.png")))).toEqual(["DOCUMENT_UPLOADED:SUCCESS"]);
    expect(await once(() => share(w.app, alice, id, bob.user.email, "VIEW"))).toEqual(["SHARE_SET:SUCCESS"]);
    expect(await once(() => share(w.app, alice, id, bob.user.email, "VIEW"))).toEqual(["SHARE_SET:NOOP"]);
    expect(await once(() => share(w.app, alice, id, bob.user.email, "DOWNLOAD"))).toEqual(["SHARE_SET:SUCCESS"]);
    expect(await once(() => share(w.app, bob, id, carol.user.email, "VIEW"))).toEqual(["SHARE_SET:DENIED"]);
    expect(await once(() => startView(w.app, bob, id))).toEqual(["DOCUMENT_VIEWED:SUCCESS"]);
    expect(await once(() => binary(as(w.app, bob).get(`/api/documents/${id}/download`)))).toEqual(["DOCUMENT_DOWNLOADED:SUCCESS"]);
    expect(await once(() => binary(as(w.app, carol).get(`/api/documents/${id}/download`)))).toEqual(["DOCUMENT_DOWNLOADED:DENIED"]);
    expect(await once(() => as(w.app, carol).get(`/api/documents/${id}`))).toEqual(["DOCUMENT_METADATA_READ:DENIED"]);
    expect(await once(() => as(w.app, alice).put(`/api/documents/${id}/admins`).send({ email: admin.email }))).toEqual(["DOCUMENT_ADMIN_ADDED:SUCCESS"]);
    expect(await once(() => as(w.app, alice).put(`/api/documents/${id}/admins`).send({ email: admin.email }))).toEqual(["DOCUMENT_ADMIN_ADDED:NOOP"]);
    expect(await once(() => as(w.app, alice).put(`/api/documents/${id}/admins`).send({ email: carol.user.email }))).toEqual(["DOCUMENT_ADMIN_ADDED:DENIED"]);
    expect(await once(() => as(w.app, adminSession).put(`/api/documents/${id}/admins`).send({ email: admin.email }))).toEqual(["DOCUMENT_ADMIN_ADDED:DENIED"]);
    expect(await once(() => as(w.app, alice).delete(`/api/documents/${id}/admins/${admin.id}`))).toEqual(["DOCUMENT_ADMIN_REMOVED:SUCCESS"]);
    expect(await once(() => as(w.app, alice).delete(`/api/documents/${id}/admins/${admin.id}`))).toEqual(["DOCUMENT_ADMIN_REMOVED:NOOP"]);
    expect(await once(() => revoke(w.app, alice, id, bob.user.id))).toEqual(["SHARE_REVOKED:SUCCESS"]);
    expect(await once(() => revoke(w.app, alice, id, bob.user.id))).toEqual(["SHARE_REVOKED:NOOP"]);
    expect(await once(() => revoke(w.app, carol, id, bob.user.id))).toEqual(["SHARE_REVOKED:DENIED"]);
    expect(await once(() => as(w.app, carol).delete(`/api/documents/${id}`))).toEqual(["DOCUMENT_DELETED:DENIED"]);
    expect(await once(() => as(w.app, alice).delete(`/api/documents/${id}`))).toEqual(["DOCUMENT_DELETED:SUCCESS"]);
    expect(await once(() => as(w.app, alice).delete(`/api/documents/${id}`))).toEqual(["DOCUMENT_DELETED:DENIED"]); // already gone: 404, audited

    const trail = await db.auditEntry.findMany({ where: { documentId: id }, orderBy: { seq: "asc" } });
    const ok = trail.find((e) => e.action === "SHARE_SET" && e.outcome === "SUCCESS")!;
    expect(ok).toMatchObject({ actorId: alice.user.id, targetUserId: bob.user.id, keyId: "test" });
    expect(ok.ip).toBeTruthy();
    expect(trail.every((e) => e.hash.length === 64)).toBe(true);
  });

  it("an action that fails and rolls back leaves NO success entry and NO change (atomic with the audit)", async () => {
    const w = makeWorld({
      auditOverride: (s) => {
        const original = s.audit.append.bind(s.audit);
        s.audit.append = async (tx, input) => {
          if (input.action === "SHARE_SET" && input.outcome === "SUCCESS") throw new Error("audit unavailable");
          return original(tx, input);
        };
        return s;
      },
    });
    const [alice, bob] = [await signIn(w.app), await signIn(w.app)];
    const id = await uploadOk(w.app, alice, await makePng(), "a.png");
    const entries = await once(() => share(w.app, alice, id, bob.user.email, "VIEW"));
    expect(entries).toEqual([]); // fail closed: no half-recorded action
    expect(await db.permission.count({ where: { documentId: id } })).toBe(0);
  });

  it("storage tampering is detected: the stored bytes no longer match the recorded SHA-256 (502, FAILED audit, nothing sent)", async () => {
    const w = makeWorld();
    const alice = await signIn(w.app);
    const id = await uploadOk(w.app, alice, await makePng(), "a.png");
    const { storageKey } = await db.document.findUniqueOrThrow({ where: { id } });
    w.store.objects.set(storageKey, Buffer.from("replaced by an attacker"));

    expect((await binary(as(w.app, alice).get(`/api/documents/${id}/download`))).status).toBe(502);
    const view = await startView(w.app, alice, id);
    expect((await binary(as(w.app, alice).get(`/api/documents/${id}/views/${view.body.view.id}/pages/1`))).status).toBe(502);
    const trail = await db.auditEntry.findMany({ where: { documentId: id, outcome: "FAILED" } });
    expect(trail.map((e) => e.action).sort()).toEqual(["DOCUMENT_DOWNLOADED", "DOCUMENT_VIEWED"]);
  });
});
