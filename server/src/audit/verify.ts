// Verifies the audit chain: recomputes every HMAC and checks every link.
//
// What this detects: an edited, deleted, inserted, reordered or truncated entry, as long as
// the attacker does NOT hold the HMAC key. What it cannot detect on its own: an attacker
// who has both database write access and the key and rewrites the whole chain consistently.
// External anchors (anchors.ts) cover that case for everything written before the last anchor.
import { GENESIS_HASH, computeHash, hashesEqual, type AuditRecord, type JsonValue } from "./canonical.js";

export type ChainProblem = { seq: string; reason: string };

export type ChainResult = {
  ok: boolean;
  entries: number;
  headSeq: string;
  headHash: string;
  problem?: ChainProblem;
};

// Reads entries with seq > after, in ascending order. Tests pass altered copies here.
export type ReadEntries = (after: bigint, limit: number) => Promise<(AuditRecord & { hash: string })[]>;
export type ReadHead = () => Promise<{ seq: bigint; hash: string } | null>;

const BATCH = 1_000;

export async function verifyChain({
  read,
  readHead,
  keys,
}: {
  read: ReadEntries;
  readHead: ReadHead;
  keys: ReadonlyMap<string, Buffer>;
}): Promise<ChainResult> {
  let seq = 0n;
  let hash = GENESIS_HASH;
  let entries = 0;

  const result = (problem?: ChainProblem): ChainResult => ({
    ok: !problem,
    entries,
    headSeq: seq.toString(),
    headHash: hash,
    ...(problem ? { problem } : {}),
  });

  for (;;) {
    const batch = await read(seq, BATCH);
    if (batch.length === 0) break;

    for (const entry of batch) {
      const bad = (reason: string) => result({ seq: entry.seq.toString(), reason });

      if (entry.seq !== seq + 1n) return bad(`sequence gap: expected ${seq + 1n}`);
      if (!hashesEqual(entry.prevHash, hash)) return bad("prevHash does not match the previous entry");
      const key = keys.get(entry.keyId);
      if (!key) return bad(`unknown key id "${entry.keyId}"`);
      if (!hashesEqual(computeHash(key, { ...entry, metadata: entry.metadata as JsonValue }), entry.hash)) {
        return bad("hash does not match the entry contents");
      }
      seq = entry.seq;
      hash = entry.hash;
      entries += 1;
    }
  }

  // The head row is what the next writer links to. It must equal the last entry.
  const head = await readHead();
  if (!head) return result({ seq: seq.toString(), reason: "audit_head row is missing" });
  if (head.seq !== seq || !hashesEqual(head.hash, hash)) {
    return result({ seq: head.seq.toString(), reason: "audit_head does not match the last entry (entries missing or head altered)" });
  }
  return result();
}
