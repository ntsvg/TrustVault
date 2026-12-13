// G2: immediate revocation, and its concurrency behaviour, on REAL PostgreSQL row locks.
// Nothing here is mocked except the storage SDK (an in-memory store that tests can pause).
import { describe, expect, it } from "vitest";
import { MemoryObjectStore } from "../src/storage/objectStore.js";
import { as, auditFor, binary, db, makePdf, makePng, makeWorld, revoke, share, signIn, startView, uploadOk, useDocTestLifecycle } from "./docHelpers.js";
import { appUrl, connect } from "./helpers.js";

useDocTestLifecycle();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// A store whose next get() pauses until the test lets it continue, so a test can act "in the middle" of a request.
class PausableStore extends MemoryObjectStore {
  private waiter: { arrived: () => void; gate: Promise<void> } | null = null;
  pauseNextGet() {
    let arrived!: () => void;
    let release!: () => void;
    const arrivedPromise = new Promise<void>((r) => (arrived = r));
    const gate = new Promise<void>((r) => (release = r));
    this.waiter = { arrived, gate };
    return { arrived: arrivedPromise, release };
  }
  override async get(key: string) {
    const w = this.waiter;
    if (w) {
      this.waiter = null;
      w.arrived();
      await w.gate;
    }
    return super.get(key);
  }
}

const pending = <T>(p: Promise<T>) => {
  const state = { settled: false };
  void p.then(() => (state.settled = true), () => (state.settled = true));
  return state;
};

async function scene(pdfPages = 0) {
  const store = new PausableStore();
  const w = makeWorld({ store });
  const [alice, bob] = [await signIn(w.app), await signIn(w.app)];
  const bytes = pdfPages ? await makePdf(pdfPages) : await makePng(100, 80);
  const id = await uploadOk(w.app, alice, bytes, pdfPages ? "d.pdf" : "d.png");
  return { w, store, alice, bob, id, bytes };
}

describe("revocation: ordering guarantees from row locks", () => {
  it("access that starts AFTER a revocation commits is denied", async () => {
    const { w, alice, bob, id } = await scene();
    await share(w.app, alice, id, bob.user.email, "DOWNLOAD");
    expect((await binary(as(w.app, bob).get(`/api/documents/${id}/download`))).status).toBe(200);
    expect((await revoke(w.app, alice, id, bob.user.id)).body).toEqual({ changed: true });
    expect((await binary(as(w.app, bob).get(`/api/documents/${id}/download`))).status).toBe(404);
    expect((await as(w.app, bob).get(`/api/documents/${id}`)).status).toBe(404);
    expect((await startView(w.app, bob, id)).status).toBe(404);
  });

  it("an access check waits for an UNCOMMITTED revocation, and is denied once it commits", async () => {
    const { w, alice, bob, id } = await scene();
    await share(w.app, alice, id, bob.user.email, "DOWNLOAD");

    // Another connection starts revoking and has not committed yet (it holds the document row FOR UPDATE).
    const revoker = await connect(appUrl);
    await revoker.query("BEGIN");
    await revoker.query(`SELECT id FROM documents WHERE id = $1 FOR UPDATE`, [id]);
    await revoker.query(`UPDATE permissions SET "revokedAt" = now() WHERE "documentId" = $1 AND "userId" = $2`, [id, bob.user.id]);

    const download = binary(as(w.app, bob).get(`/api/documents/${id}/download`)).then((r) => r);
    const state = pending(download);
    await sleep(600);
    expect(state.settled).toBe(false); // blocked on the lock: it cannot see the old permission

    await revoker.query("COMMIT");
    await revoker.end();
    expect((await download).status).toBe(404); // after the wait it sees the revocation
  });

  it("a revocation waits for an in-flight access check (it does not slip in half-way), then takes effect", async () => {
    const { w, alice, bob, id } = await scene();
    await share(w.app, alice, id, bob.user.email, "DOWNLOAD");

    const reader = await connect(appUrl);
    await reader.query("BEGIN");
    await reader.query(`SELECT id FROM documents WHERE id = $1 FOR SHARE`, [id]); // an access check in progress

    const revocation = revoke(w.app, alice, id, bob.user.id).then((r) => r);
    const state = pending(revocation);
    await sleep(600);
    expect(state.settled).toBe(false);

    await reader.query("COMMIT");
    await reader.end();
    expect((await revocation).body).toEqual({ changed: true });
    expect((await binary(as(w.app, bob).get(`/api/documents/${id}/download`))).status).toBe(404);
  });
});

describe("revocation: the final recheck after slow work", () => {
  it("download: revoked while the bytes are being fetched -> nothing is sent, DENIED is audited, no SUCCESS entry", async () => {
    const { w, store, alice, bob, id } = await scene();
    await share(w.app, alice, id, bob.user.email, "DOWNLOAD");

    const hold = store.pauseNextGet();
    const download = binary(as(w.app, bob).get(`/api/documents/${id}/download`)).then((r) => r);
    await hold.arrived; // precheck has passed; storage read is in progress

    expect((await revoke(w.app, alice, id, bob.user.id)).body).toEqual({ changed: true }); // completes: no lock is held during the read
    hold.release();

    const res = await download;
    expect(res.status).toBe(404);
    expect(Buffer.isBuffer(res.body) ? res.body.length : 0).toBeLessThan(200); // an error body, not the document
    const trail = await auditFor(id);
    expect(trail.filter((e) => e.action === "DOCUMENT_DOWNLOADED" && e.outcome === "SUCCESS")).toHaveLength(0);
    expect(trail.find((e) => e.action === "DOCUMENT_DOWNLOADED" && e.outcome === "DENIED")?.metadata).toMatchObject({ stage: "final" });
  });

  it("view page: revoked while rendering -> no image is sent", async () => {
    const { w, store, alice, bob, id } = await scene();
    await share(w.app, alice, id, bob.user.email, "VIEW");
    const view = await startView(w.app, bob, id);
    const url = `/api/documents/${id}/views/${view.body.view.id}/pages/1`;

    const hold = store.pauseNextGet();
    const page = binary(as(w.app, bob).get(url)).then((r) => r);
    await hold.arrived;
    await revoke(w.app, alice, id, bob.user.id);
    hold.release();

    const res = await page;
    expect(res.status).toBe(404);
    expect(res.headers["content-type"]).not.toBe("image/png");
  });

  it("view page: an existing view session stops working the moment access is revoked (and its rows are removed)", async () => {
    const { w, alice, bob, id } = await scene();
    await share(w.app, alice, id, bob.user.email, "VIEW");
    const view = await startView(w.app, bob, id);
    const url = `/api/documents/${id}/views/${view.body.view.id}/pages/1`;
    expect((await binary(as(w.app, bob).get(url))).status).toBe(200);
    await revoke(w.app, alice, id, bob.user.id);
    expect((await binary(as(w.app, bob).get(url))).status).toBe(404);
    expect(await db.viewSession.count({ where: { documentId: id, userId: bob.user.id } })).toBe(0);
  });

  it("re-sharing after a revocation does NOT revive the old view session", async () => {
    const { w, alice, bob, id } = await scene();
    await share(w.app, alice, id, bob.user.email, "VIEW");
    const view = await startView(w.app, bob, id);
    await revoke(w.app, alice, id, bob.user.id);
    await share(w.app, alice, id, bob.user.email, "VIEW");
    expect((await binary(as(w.app, bob).get(`/api/documents/${id}/views/${view.body.view.id}/pages/1`))).status).toBe(404);
  });

  it("document deleted while the bytes are being fetched -> not sent", async () => {
    const { w, store, alice, id } = await scene();
    const hold = store.pauseNextGet();
    const download = binary(as(w.app, alice).get(`/api/documents/${id}/download`)).then((r) => r);
    await hold.arrived;
    await as(w.app, alice).delete(`/api/documents/${id}`);
    hold.release();
    expect((await download).status).toBe(404);
  });

  it("logout while the bytes are being fetched -> not sent (401)", async () => {
    const { w, store, alice, id } = await scene();
    const hold = store.pauseNextGet();
    const download = binary(as(w.app, alice).get(`/api/documents/${id}/download`)).then((r) => r);
    await hold.arrived;
    expect((await as(w.app, alice).post("/api/auth/logout").send({})).status).toBe(204);
    hold.release();
    expect((await download).status).toBe(401);
  });

  it("account disabled while the bytes are being fetched -> not sent (401)", async () => {
    const { w, store, alice, id } = await scene();
    const hold = store.pauseNextGet();
    const download = binary(as(w.app, alice).get(`/api/documents/${id}/download`)).then((r) => r);
    await hold.arrived;
    await db.$executeRaw`UPDATE users SET status = 'DISABLED' WHERE id = ${alice.user.id}::uuid`;
    hold.release();
    expect((await download).status).toBe(401);
  });

  it("downgrade DOWNLOAD -> VIEW while fetching -> download not sent (403)", async () => {
    const { w, store, alice, bob, id } = await scene();
    await share(w.app, alice, id, bob.user.email, "DOWNLOAD");
    const hold = store.pauseNextGet();
    const download = binary(as(w.app, bob).get(`/api/documents/${id}/download`)).then((r) => r);
    await hold.arrived;
    await share(w.app, alice, id, bob.user.email, "VIEW");
    hold.release();
    expect((await download).status).toBe(403);
  });
});

describe("revocation: concurrent stress on real locks", () => {
  it("accesses racing a revocation: nothing starting after the revoke response succeeds, and the audit order proves the cut-off", async () => {
    const { w, alice, bob, id } = await scene();
    for (let round = 0; round < 12; round += 1) {
      await share(w.app, alice, id, bob.user.email, "DOWNLOAD");
      const started: { at: number; status: number }[] = [];
      const reads = Array.from({ length: 5 }, async (_, i) => {
        await sleep(i * 4);
        const at = performance.now();
        const res = await binary(as(w.app, bob).get(`/api/documents/${id}/download`));
        started.push({ at, status: res.status });
      });
      const revoked = (async () => {
        await sleep(8);
        const res = await revoke(w.app, alice, id, bob.user.id);
        return { at: performance.now(), body: res.body };
      })();
      const [done] = await Promise.all([revoked, ...reads]);
      expect(done.body).toEqual({ changed: true });

      for (const r of started) {
        expect([200, 404]).toContain(r.status); // never a 500 or a hang
        if (r.at > done.at) expect(r.status).toBe(404); // started after the revocation finished: must be denied
      }
      // The audit chain gives the same cut-off from the database side.
      const trail = await auditFor(id);
      const lastRevoke = Math.max(...trail.filter((e) => e.action === "SHARE_REVOKED" && e.outcome === "SUCCESS").map((e) => Number(e.seq)));
      const lateSuccess = trail.filter((e) => e.action === "DOCUMENT_DOWNLOADED" && e.outcome === "SUCCESS" && Number(e.seq) > lastRevoke);
      expect(lateSuccess).toHaveLength(0);
    }
  }, 60_000);

  it("concurrent identical shares and revokes: exactly one effective change, the rest are NOOP", async () => {
    const { w, alice, bob, id } = await scene();
    const shares = await Promise.all(Array.from({ length: 6 }, () => share(w.app, alice, id, bob.user.email, "VIEW")));
    expect(shares.filter((r) => r.body.changed === true)).toHaveLength(1);
    expect(shares.filter((r) => r.body.changed === false)).toHaveLength(5);
    expect(await db.permission.count({ where: { documentId: id } })).toBe(1);

    const revokes = await Promise.all(Array.from({ length: 6 }, () => revoke(w.app, alice, id, bob.user.id)));
    expect(revokes.filter((r) => r.body.changed === true)).toHaveLength(1);
    const trail = await auditFor(id);
    expect(trail.filter((e) => e.action === "SHARE_SET").map((e) => e.outcome).sort()).toEqual(["NOOP", "NOOP", "NOOP", "NOOP", "NOOP", "SUCCESS"]);
    expect(trail.filter((e) => e.action === "SHARE_REVOKED" && e.outcome === "SUCCESS")).toHaveLength(1);
  });

  it("a mixed storm of shares, revokes, views, downloads, admin changes and deletes never deadlocks or returns 500", async () => {
    const w = makeWorld();
    const [alice, bob, carol] = [await signIn(w.app), await signIn(w.app), await signIn(w.app)];
    const docs = [await uploadOk(w.app, alice, await makePng(), "a.png"), await uploadOk(w.app, alice, await makePng(), "b.png")];
    const statuses: number[] = [];
    const ops: (() => Promise<{ status: number }>)[] = [];
    for (let i = 0; i < 40; i += 1) {
      const d = docs[i % 2]!;
      const who = i % 2 ? bob : carol;
      ops.push(
        () => share(w.app, alice, d, who.user.email, i % 3 ? "VIEW" : "DOWNLOAD"),
        () => revoke(w.app, alice, d, who.user.id),
        () => binary(as(w.app, who).get(`/api/documents/${d}/download`)),
        () => startView(w.app, who, d),
        () => as(w.app, who).get(`/api/documents/${d}`),
      );
    }
    ops.push(() => as(w.app, alice).delete(`/api/documents/${docs[1]}`));
    // run in waves of 8 (the connection pool holds 10)
    for (let i = 0; i < ops.length; i += 8) {
      const wave = await Promise.all(ops.slice(i, i + 8).map((op) => op()));
      statuses.push(...wave.map((r) => r.status));
    }
    expect(statuses.filter((s) => s >= 500)).toEqual([]);
    expect(statuses.length).toBe(ops.length);
  }, 120_000);
});

describe("revocation: scope of the guarantee", () => {
  it("bytes already delivered are out of reach: the audit shows the download fully preceded the revoke", async () => {
    const { w, alice, bob, id, bytes } = await scene();
    await share(w.app, alice, id, bob.user.email, "DOWNLOAD");
    const res = await binary(as(w.app, bob).get(`/api/documents/${id}/download`));
    await revoke(w.app, alice, id, bob.user.id);
    expect(Buffer.from(res.body).equals(bytes)).toBe(true); // the recipient still holds what was delivered legitimately
    const trail = await auditFor(id);
    const download = trail.find((e) => e.action === "DOCUMENT_DOWNLOADED" && e.outcome === "SUCCESS")!;
    const revocation = trail.find((e) => e.action === "SHARE_REVOKED" && e.outcome === "SUCCESS")!;
    expect(Number(download.seq)).toBeLessThan(Number(revocation.seq));
  });

  it("view sessions are tied to one user, one login session and one document, and expire", async () => {
    const { w, alice, bob, id } = await scene();
    await share(w.app, alice, id, bob.user.email, "VIEW");
    const view = await startView(w.app, bob, id);
    const url = `/api/documents/${id}/views/${view.body.view.id}/pages/1`;

    expect((await binary(as(w.app, alice).get(url))).status).toBe(404); // someone else's view id
    const otherLogin = await signIn(w.app, bob.user); // same user, different login session
    expect((await binary(as(w.app, otherLogin).get(url))).status).toBe(404);

    w.now.current = new Date(Date.now() + 16 * 60_000); // view sessions last 15 minutes
    expect((await binary(as(w.app, bob).get(url))).status).toBe(404);
  });
});
