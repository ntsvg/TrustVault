// Wires the audit pieces together from the environment. Used by the server and the CLI scripts.
import { anchorDriver, type Env } from "../config/env.js";
import type { Db } from "../db/prisma.js";
import type { JsonValue } from "./canonical.js";
import {
  FileAnchorStore,
  MemoryAnchorStore,
  SupabaseAnchorStore,
  createAnchorService,
  type AnchorStore,
} from "./anchors.js";
import { createAuditService } from "./log.js";
import { verifyChain, type ChainResult } from "./verify.js";
import type { AnchorVerification } from "./anchors.js";

export function createAnchorStore(env: Env): AnchorStore {
  switch (anchorDriver(env)) {
    case "memory":
      return new MemoryAnchorStore();
    case "file":
      return new FileAnchorStore(env.ANCHOR_DIR!);
    case "supabase":
      return new SupabaseAnchorStore(env.SUPABASE_URL!, env.SUPABASE_SECRET_KEY!, env.SUPABASE_ANCHOR_BUCKET!);
  }
}

export type VerificationReport = { ok: boolean; chain: ChainResult; anchors: AnchorVerification };

export function createAuditServices({ env, db, now, anchorStore = createAnchorStore(env), anchorIgnoreBefore }: {
  env: Env;
  db: Db;
  now: () => Date;
  anchorStore?: AnchorStore;
  anchorIgnoreBefore?: Date; // see createAnchorService; tests only
}) {
  const key = Buffer.from(env.AUDIT_HMAC_KEY, "base64");
  const keys = new Map([[env.AUDIT_KEY_ID, key]]);
  const audit = createAuditService({ key, keyId: env.AUDIT_KEY_ID, now });
  const anchors = createAnchorService({ db, store: anchorStore, audit, keys, keyId: env.AUDIT_KEY_ID, now, ignoreBefore: anchorIgnoreBefore });

  const checkChain = () =>
    verifyChain({
      keys,
      read: async (after, limit) =>
        (await db.auditEntry.findMany({ where: { seq: { gt: after } }, orderBy: { seq: "asc" }, take: limit })).map((row) => ({
          ...row,
          metadata: row.metadata as JsonValue,
        })),
      readHead: () => db.auditHead.findUnique({ where: { id: 1 } }),
    });

  // Read-only check: chain links and HMACs, then external anchors.
  async function check(): Promise<VerificationReport> {
    const [chain, anchorResult] = await Promise.all([checkChain(), anchors.verify()]);
    return { ok: chain.ok && anchorResult.ok, chain, anchors: anchorResult };
  }

  return {
    audit,
    anchors,
    anchorStore,
    keys,
    check,
    // The API's version: the check itself is an audited action (AUDIT_VERIFIED).
    async verifyAndRecord(actor: { id: string; ip: string | null }): Promise<VerificationReport> {
      const report = await check();
      await db.$transaction((tx) =>
        audit.append(tx, {
          actorId: actor.id,
          ip: actor.ip,
          action: "AUDIT_VERIFIED",
          outcome: report.ok ? "SUCCESS" : "FAILED",
          metadata: {
            entries: report.chain.entries,
            headSeq: report.chain.headSeq,
            anchors: report.anchors.anchors,
            ...(report.chain.problem ? { chainProblemAt: report.chain.problem.seq } : {}),
            anchorProblems: report.anchors.problems.length,
          },
        }),
      );
      return report;
    },
  };
}

export type AuditServices = ReturnType<typeof createAuditServices>;
