// Canonical form of an audit record and its HMAC.
//
// The hash must be reproducible byte for byte years later, by a different process, from
// values read back out of PostgreSQL. So the canonical text uses only things that survive
// a database round trip unchanged: strings, safe integers, booleans, null, arrays and
// objects with sorted keys. Floats are refused (jsonb may re-format them).
import { createHmac, timingSafeEqual } from "node:crypto";

export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

export const GENESIS_HASH = "0".repeat(64);
const HASH_DOMAIN = "trustvault-audit-v1\n";

export type AuditRecord = {
  seq: bigint;
  occurredAt: Date;
  actorId: string | null;
  action: string;
  outcome: string;
  documentId: string | null;
  targetUserId: string | null;
  ip: string | null;
  metadata: JsonValue;
  keyId: string;
  prevHash: string;
};

// JSON with object keys sorted, so the same data always gives the same text.
export function canonicalJson(value: JsonValue): string {
  if (value === null || typeof value === "boolean" || typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) throw new TypeError("audit metadata numbers must be safe integers");
    return String(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (typeof value === "object") {
    const keys = Object.keys(value).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key] as JsonValue)}`).join(",")}}`;
  }
  throw new TypeError("audit metadata must be plain JSON");
}

// Field order is fixed here, and "v" lets a future format change be told apart.
export function canonicalRecord(record: AuditRecord): string {
  return canonicalJson({
    v: 1,
    seq: record.seq.toString(),
    occurredAt: record.occurredAt.toISOString(),
    actorId: record.actorId,
    action: record.action,
    outcome: record.outcome,
    documentId: record.documentId,
    targetUserId: record.targetUserId,
    ip: record.ip,
    metadata: record.metadata,
    keyId: record.keyId,
    prevHash: record.prevHash,
  });
}

// HMAC-SHA256 over the canonical text. prevHash is inside it, which is what chains the entries.
export function computeHash(key: Buffer, record: AuditRecord): string {
  return createHmac("sha256", key).update(HASH_DOMAIN).update(canonicalRecord(record)).digest("hex");
}

export function hashesEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
