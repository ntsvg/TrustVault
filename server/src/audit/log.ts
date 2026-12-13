// Appends entries to the tamper-evident audit log.
//
// Every entry is written inside the SAME database transaction as the action it records,
// so "the action happened" and "the entry exists" commit or roll back together. For a
// denied request the route commits a transaction that holds only the DENIED entry.
//
// Concurrency: the audit head row is locked FOR UPDATE, so entries are appended one at a
// time and each gets seq = previous + 1 and prevHash = previous hash. The lock is always
// the LAST one taken in a transaction (see docs/MODULE-3.md, lock order), so it cannot
// take part in a deadlock. The database trigger audit_entry_advance_head independently
// refuses any entry that does not continue the chain.
import type { Prisma } from "../generated/prisma/client.js";
import type { AuditAction, AuditOutcome } from "../generated/prisma/enums.js";
import { canonicalJson, computeHash, type AuditRecord, type JsonValue } from "./canonical.js";

export type AuditInput = {
  actorId: string | null;
  action: AuditAction;
  outcome: AuditOutcome;
  documentId?: string | null;
  targetUserId?: string | null;
  ip?: string | null;
  metadata?: Record<string, JsonValue>;
};

export type AuditService = ReturnType<typeof createAuditService>;

const MAX_METADATA_CHARS = 2_000;
const MAX_IP_CHARS = 64;

export function createAuditService({ key, keyId, now }: { key: Buffer; keyId: string; now: () => Date }) {
  return {
    keyId,

    // Must be called with a transaction client. Returns the new entry's position.
    async append(tx: Prisma.TransactionClient, input: AuditInput): Promise<{ seq: bigint; hash: string }> {
      const metadata = input.metadata ?? {};
      // Throws on floats or non-JSON values, before anything is written.
      if (canonicalJson(metadata).length > MAX_METADATA_CHARS) throw new RangeError("audit metadata too large");

      const [head] = await tx.$queryRaw<{ seq: bigint; hash: string }[]>`
        SELECT "seq", "hash" FROM "audit_head" WHERE "id" = 1 FOR UPDATE`;
      if (!head) throw new Error("audit_head row is missing");

      const record: AuditRecord & { action: AuditAction; outcome: AuditOutcome } = {
        seq: head.seq + 1n,
        occurredAt: now(),
        actorId: input.actorId,
        action: input.action,
        outcome: input.outcome,
        documentId: input.documentId ?? null,
        targetUserId: input.targetUserId ?? null,
        ip: input.ip ? input.ip.slice(0, MAX_IP_CHARS) : null,
        metadata,
        keyId,
        prevHash: head.hash,
      };
      const hash = computeHash(key, record);

      await tx.auditEntry.create({ data: { ...record, metadata: metadata as Prisma.InputJsonObject, hash } });
      return { seq: record.seq, hash };
    },
  };
}
