// Runs an action on a document under the approved locking protocol (docs/MODULE-3.md).
//
// LOCK ORDER (every transaction, always in this order, so deadlock is impossible):
//   1. users row of the actor      (FOR SHARE)  - account still ACTIVE
//   2. sessions row of the actor   (FOR SHARE)  - session still alive
//   3. users row of the target     (FOR SHARE)  - only for share/admin actions
//   4. documents row               (FOR SHARE to read content, FOR UPDATE to change anything)
//   5. permission / delegation rows of the document
//   6. audit_head                  (FOR UPDATE, taken inside audit.append, always last)
//
// Under READ COMMITTED a row lock makes the statement wait for the other transaction and then
// see ITS COMMITTED RESULT. So after step 4 the permission read is the truth at that instant:
// a revocation either committed before (access denied) or waits for us (we are first).
// Revocation takes the document FOR UPDATE, so it cannot interleave with a content check.
import { Prisma, type Prisma as PrismaTypes } from "../generated/prisma/client.js";
import type { AuditAction } from "../generated/prisma/enums.js";
import type { AuditService } from "../audit/log.js";
import { IDLE_TIMEOUT_MS } from "../auth/config.js";
import type { AuthContext } from "../auth/types.js";
import type { Db } from "../db/prisma.js";
import { HttpError } from "../middleware/errors.js";
import { decide, type AccessFacts, type Capability, type Decision } from "./decide.js";

export type Tx = PrismaTypes.TransactionClient;
export type LockMode = "share" | "update";

// Returned (not thrown) from inside a transaction so the denial's audit entry still commits.
export class Denial {
  constructor(readonly error: HttpError) {}
}

export type DocumentRow = {
  id: string;
  ownerId: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  pageCount: number;
  sha256: string;
  storageKey: string;
  createdAt: Date;
};

export type TargetUser = { id: string; email: string; role: "USER" | "ADMIN"; status: "ACTIVE" | "DISABLED" };

export type Granted = {
  actor: { id: string; role: "USER" | "ADMIN" };
  document: DocumentRow;
  decision: Extract<Decision, { allowed: true }>;
  level: "VIEW" | "DOWNLOAD" | null;
  target: TargetUser | null;
};

export type AuthorizeRequest = {
  auth: AuthContext;
  ip: string | null;
  documentId: string;
  capability: Capability;
  mode: LockMode;
  now: Date;
  // The audit action recorded if this request is DENIED (the grantedFn records its own success).
  action: AuditAction;
  auditContext?: Record<string, string | number | boolean>;
  // Optional second user involved (recipient of a share, an admin being appointed...).
  target?: { email: string } | { id: string };
};

const TX_OPTIONS = { maxWait: 10_000, timeout: 20_000 } as const;
const lockClause = (mode: LockMode) => (mode === "update" ? Prisma.raw("FOR UPDATE") : Prisma.raw("FOR SHARE"));

export const isUuid = (value: string): boolean =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

// Steps 1-2. Returns null if the account is disabled or the session has ended since requireAuth ran.
export async function lockActor(tx: Tx, auth: AuthContext, now: Date): Promise<{ id: string; role: "USER" | "ADMIN" } | null> {
  const users = await tx.$queryRaw<{ id: string; role: "USER" | "ADMIN"; status: string }[]>`
    SELECT "id", "role", "status" FROM "users" WHERE "id" = ${auth.user.id}::uuid FOR SHARE`;
  const user = users[0];
  if (!user || user.status !== "ACTIVE") return null;

  const sessions = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "sessions"
     WHERE "id" = ${auth.sessionId}::uuid
       AND "expiresAt" > ${now.toISOString()}::timestamptz
       AND "lastSeenAt" > ${new Date(now.getTime() - IDLE_TIMEOUT_MS).toISOString()}::timestamptz
       FOR SHARE`;
  if (sessions.length === 0) return null;
  return { id: user.id, role: user.role };
}

// Step 3.
async function lockTarget(tx: Tx, target: { email: string } | { id: string }): Promise<TargetUser | null> {
  let id: string | undefined;
  if ("id" in target) id = target.id;
  else {
    // Looked up without a lock, then locked by id; the status is read again after the lock.
    const found = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "users" WHERE "email" = ${target.email}`;
    id = found[0]?.id;
  }
  if (!id) return null;
  const rows = await tx.$queryRaw<TargetUser[]>`
    SELECT "id", "email", "role", "status" FROM "users" WHERE "id" = ${id}::uuid FOR SHARE`;
  return rows[0] ?? null;
}

// Steps 4-5.
export async function loadDocument(tx: Tx, documentId: string, actor: { id: string; role: "USER" | "ADMIN" }, mode: LockMode) {
  const documents = await tx.$queryRaw<(DocumentRow & { status: string })[]>(Prisma.sql`
    SELECT "id", "ownerId", "originalName", "mimeType", "sizeBytes", "pageCount", "sha256", "storageKey", "status", "createdAt"
      FROM "documents" WHERE "id" = ${documentId}::uuid ${lockClause(mode)}`);
  const row = documents[0];
  const document = row && row.status === "ACTIVE" ? row : null;
  if (!document) return { document: null, facts: { document: null, actor, hasActiveDelegation: false, level: null } satisfies AccessFacts };

  const permissions = await tx.$queryRaw<{ level: "VIEW" | "DOWNLOAD" }[]>`
    SELECT "level" FROM "permissions"
     WHERE "documentId" = ${documentId}::uuid AND "userId" = ${actor.id}::uuid AND "revokedAt" IS NULL FOR SHARE`;
  const delegations = await tx.$queryRaw<{ adminId: string }[]>`
    SELECT "adminId" FROM "document_admins"
     WHERE "documentId" = ${documentId}::uuid AND "adminId" = ${actor.id}::uuid AND "revokedAt" IS NULL FOR SHARE`;

  const facts: AccessFacts = {
    document: { ownerId: document.ownerId },
    actor,
    hasActiveDelegation: delegations.length > 0,
    level: permissions[0]?.level ?? null,
  };
  return { document, facts };
}

// The single entry point for every document action. `granted` runs ONLY if the decision is
// "allowed", inside the same transaction, with all locks still held. It returns its result, or
// a Denial after recording its own DENIED audit entry.
export async function authorize<T>(
  db: Db,
  audit: AuditService,
  request: AuthorizeRequest,
  granted: (tx: Tx, context: Granted) => Promise<T | Denial>,
): Promise<T> {
  const { auth, ip, documentId, capability, mode, now, action } = request;
  const base = { actorId: auth.user.id, documentId, ip, action, outcome: "DENIED" as const };

  const outcome = await db.$transaction(async (tx): Promise<{ value: T } | Denial> => {
    const actor = await lockActor(tx, auth, now);
    if (!actor) {
      await audit.append(tx, { ...base, metadata: { ...request.auditContext, reason: "session_ended", capability } });
      return new Denial(new HttpError(401, "Authentication required"));
    }

    const target = request.target ? await lockTarget(tx, request.target) : null;
    const { document, facts } = await loadDocument(tx, documentId, actor, mode);
    const decision = decide(facts, capability);

    if (!decision.allowed) {
      await audit.append(tx, { ...base, metadata: { ...request.auditContext, reason: decision.reason, capability } });
      return new Denial(new HttpError(decision.status, decision.status === 404 ? "Not found" : "Forbidden"));
    }

    const result = await granted(tx, { actor, document: document!, decision, level: facts.level, target });
    return result instanceof Denial ? result : { value: result };
  }, TX_OPTIONS);

  if (outcome instanceof Denial) throw outcome.error; // thrown only AFTER the commit
  return outcome.value;
}

// Records a DENIED entry for a request that never reached a document (for example a bad id).
export async function recordDenial(db: Db, audit: AuditService, entry: Parameters<AuditService["append"]>[1]): Promise<void> {
  await db.$transaction((tx) => audit.append(tx, { ...entry, outcome: "DENIED" }));
}
