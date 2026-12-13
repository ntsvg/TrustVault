// External audit-chain anchors.
//
// An anchor is a small signed note {seq, hash} saying "at this moment the chain's head was
// entry N with this hash". Anchors are written to a store the database cannot rewrite
// (a separate bucket, a directory on another volume). If someone with database access and the
// HMAC key later rebuilds the chain, entry N's hash no longer matches the anchor and
// verification fails. Anchors are write-once: a second anchor for the same seq is refused.
//
// Honest limit: anchors only protect entries up to the newest anchor, and the store is only
// as independent as the credentials that guard it. See docs/MODULE-3.md.
import { createHmac } from "node:crypto";
import { mkdir, open, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import type { Db } from "../db/prisma.js";
import { hashesEqual } from "./canonical.js";
import type { AuditService } from "./log.js";

export type Anchor = { seq: string; hash: string; keyId: string; anchoredAt: string; sig: string };

export class AnchorExistsError extends Error {}

// Minimal store contract: write once, list everything.
export interface AnchorStore {
  put(anchor: Anchor): Promise<void>;
  list(): Promise<unknown[]>;
}

const objectName = (seq: string) => `${seq.padStart(12, "0")}.json`;

export class MemoryAnchorStore implements AnchorStore {
  readonly items = new Map<string, Anchor>();
  async put(anchor: Anchor) {
    if (this.items.has(anchor.seq)) throw new AnchorExistsError(anchor.seq);
    this.items.set(anchor.seq, anchor);
  }
  async list() {
    return [...this.items.values()];
  }
}

// One JSON file per anchor. "wx" fails if the file exists, so a file is never overwritten.
export class FileAnchorStore implements AnchorStore {
  constructor(private readonly dir: string) {}
  async put(anchor: Anchor) {
    await mkdir(this.dir, { recursive: true });
    let handle;
    try {
      handle = await open(join(this.dir, objectName(anchor.seq)), "wx", 0o600);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new AnchorExistsError(anchor.seq);
      throw error;
    }
    try {
      await handle.writeFile(JSON.stringify(anchor));
      await handle.sync(); // on disk before we report success
    } finally {
      await handle.close();
    }
  }
  async list() {
    await mkdir(this.dir, { recursive: true });
    const out: unknown[] = [];
    for (const name of (await readdir(this.dir)).filter((n) => n.endsWith(".json")).sort()) {
      try {
        out.push(JSON.parse(await readFile(join(this.dir, name), "utf8")));
      } catch {
        out.push({ unreadable: name }); // reported by verification, never silently dropped
      }
    }
    return out;
  }
}

// A dedicated private Supabase bucket. upsert:false makes overwriting an error.
export class SupabaseAnchorStore implements AnchorStore {
  private readonly client;
  constructor(
    url: string,
    secretKey: string,
    private readonly bucket: string,
  ) {
    this.client = createClient(url, secretKey, { auth: { persistSession: false, autoRefreshToken: false } });
  }
  async put(anchor: Anchor) {
    const { error } = await this.client.storage
      .from(this.bucket)
      .upload(objectName(anchor.seq), Buffer.from(JSON.stringify(anchor)), { contentType: "application/json", upsert: false });
    if (error) {
      if (/exists|duplicate/i.test(error.message)) throw new AnchorExistsError(anchor.seq);
      throw new Error(`anchor upload failed: ${error.message}`);
    }
  }
  async list() {
    const out: unknown[] = [];
    for (let offset = 0; ; offset += 100) {
      const { data, error } = await this.client.storage.from(this.bucket).list("", { limit: 100, offset, sortBy: { column: "name", order: "asc" } });
      if (error) throw new Error(`anchor listing failed: ${error.message}`);
      if (!data || data.length === 0) break;
      for (const file of data) {
        const download = await this.client.storage.from(this.bucket).download(file.name);
        if (download.error || !download.data) {
          out.push({ unreadable: file.name });
          continue;
        }
        try {
          out.push(JSON.parse(await download.data.text()));
        } catch {
          out.push({ unreadable: file.name });
        }
      }
      if (data.length < 100) break;
    }
    return out;
  }
  // Startup check: anchors must never be publicly readable.
  async assertPrivate() {
    const { data, error } = await this.client.storage.getBucket(this.bucket);
    if (error || !data) throw new Error(`anchor bucket "${this.bucket}" is not reachable`);
    if (data.public) throw new Error(`anchor bucket "${this.bucket}" is public; refusing to start`);
  }
}

// --- signing -----------------------------------------------------------------------------

export function signAnchor(key: Buffer, fields: Omit<Anchor, "sig">): string {
  return createHmac("sha256", key)
    .update(`trustvault-anchor-v1\n${fields.seq}\n${fields.hash}\n${fields.keyId}\n${fields.anchoredAt}`)
    .digest("hex");
}

export type AnchorVerification = {
  ok: boolean;
  anchors: number;
  latestSeq: string | null;
  problems: string[];
  // Present in the store but not recorded in the chain (a crash between the two writes). Harmless.
  unlogged: string[];
};

export function createAnchorService({
  db,
  store,
  audit,
  keys,
  keyId,
  now,
  ignoreBefore,
}: {
  db: Db;
  store: AnchorStore;
  audit: AuditService;
  keys: ReadonlyMap<string, Buffer>;
  keyId: string;
  now: () => Date;
  // Optional verification window: anchors made, and anchorings logged, before this instant are
  // not checked. Production leaves it unset (everything is checked). The tests set it because the
  // shared test database outlives each test's in-memory anchor store.
  ignoreBefore?: Date;
}) {
  const signingKey = keys.get(keyId)!;

  async function create(actor: { id: string; ip: string | null } | null): Promise<{ outcome: "SUCCESS" | "NOOP"; anchor?: Anchor }> {
    const head = await db.auditHead.findUniqueOrThrow({ where: { id: 1 } });
    const seq = head.seq.toString();
    const base = { actorId: actor?.id ?? null, ip: actor?.ip ?? null, action: "AUDIT_ANCHORED" as const };

    // Nothing to anchor yet, or this exact head is already anchored.
    const existing = head.seq === 0n ? undefined : (await store.list()).find((a) => (a as Anchor)?.seq === seq);
    if (head.seq === 0n || existing) {
      await db.$transaction((tx) => audit.append(tx, { ...base, outcome: "NOOP", metadata: { anchoredSeq: seq } }));
      return { outcome: "NOOP" };
    }

    const fields = { seq, hash: head.hash, keyId, anchoredAt: now().toISOString() };
    const anchor: Anchor = { ...fields, sig: signAnchor(signingKey, fields) };
    try {
      await store.put(anchor);
    } catch (error) {
      await db.$transaction((tx) => audit.append(tx, { ...base, outcome: "FAILED", metadata: { anchoredSeq: seq } }));
      throw error;
    }
    await db.$transaction((tx) => audit.append(tx, { ...base, outcome: "SUCCESS", metadata: { anchoredSeq: seq } }));
    return { outcome: "SUCCESS", anchor };
  }

  return {
    create,

    // For the scheduler: only anchors when something other than an anchoring entry is new,
    // otherwise every anchor would cause another anchor, forever.
    async anchorIfNeeded(): Promise<boolean> {
      const lastAnchored = await db.auditEntry.findFirst({
        where: { action: "AUDIT_ANCHORED", outcome: "SUCCESS" },
        orderBy: { seq: "desc" },
      });
      const sinceSeq = lastAnchored ? BigInt((lastAnchored.metadata as { anchoredSeq: string }).anchoredSeq) : 0n;
      const fresh = await db.auditEntry.count({ where: { seq: { gt: sinceSeq }, action: { not: "AUDIT_ANCHORED" } } });
      if (fresh === 0) return false;
      return (await create(null)).outcome === "SUCCESS";
    },

    async verify(): Promise<AnchorVerification> {
      const problems: string[] = [];
      const raw = await store.list();
      const seen = new Set<string>();
      let latest = 0n;

      for (const item of raw) {
        const anchor = item as Partial<Anchor> & { unreadable?: string };
        if (ignoreBefore && anchor.anchoredAt && new Date(anchor.anchoredAt) < ignoreBefore) continue;
        if (!anchor.seq || !anchor.hash || !anchor.keyId || !anchor.anchoredAt || !anchor.sig || !/^\d+$/.test(anchor.seq)) {
          problems.push(`unreadable or malformed anchor${anchor.unreadable ? ` (${anchor.unreadable})` : ""}`);
          continue;
        }
        const key = keys.get(anchor.keyId);
        if (!key) {
          problems.push(`anchor ${anchor.seq}: unknown key id`);
          continue;
        }
        if (!hashesEqual(signAnchor(key, anchor as Omit<Anchor, "sig">), anchor.sig)) {
          problems.push(`anchor ${anchor.seq}: signature invalid`);
          continue;
        }
        const entry = await db.auditEntry.findUnique({ where: { seq: BigInt(anchor.seq) } });
        if (!entry) problems.push(`anchor ${anchor.seq}: the chain has no such entry (entries deleted?)`);
        else if (!hashesEqual(entry.hash, anchor.hash)) problems.push(`anchor ${anchor.seq}: chain entry hash differs from the anchor (chain rewritten?)`);
        seen.add(anchor.seq);
        if (BigInt(anchor.seq) > latest) latest = BigInt(anchor.seq);
      }

      // Every anchoring the chain claims happened must still exist outside the database.
      const logged = await db.auditEntry.findMany({
        where: { action: "AUDIT_ANCHORED", outcome: "SUCCESS", ...(ignoreBefore ? { occurredAt: { gte: ignoreBefore } } : {}) },
        select: { metadata: true },
      });
      const loggedSeqs = new Set(logged.map((e) => (e.metadata as { anchoredSeq: string }).anchoredSeq));
      for (const seq of loggedSeqs) if (!seen.has(seq)) problems.push(`anchor ${seq} is recorded in the chain but missing from the anchor store`);
      const unlogged = [...seen].filter((seq) => !loggedSeqs.has(seq));

      return { ok: problems.length === 0, anchors: seen.size, latestSeq: seen.size ? latest.toString() : null, problems, unlogged };
    },
  };
}

export type AnchorService = ReturnType<typeof createAnchorService>;
