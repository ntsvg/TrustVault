// Shapes of the Module 3 API responses. Written from the server code (see docs/MODULE-4.md for the mapping).
export type Role = "USER" | "ADMIN";
export type AccessLevel = "VIEW" | "DOWNLOAD";
export type Relationship = "owner" | "admin" | "shared";

export type User = { id: string; email: string; displayName: string; role: Role };

// What the server says the caller may do. The UI only uses it to decide what to OFFER;
// the server decides again on every request.
export type Access = {
  relationship: Relationship;
  level: AccessLevel | null;
  canView: boolean;
  canDownload: boolean;
  canManage: boolean;
} | null;

export type DocumentSummary = {
  id: string;
  name: string;
  mimeType: "application/pdf" | "image/png" | "image/jpeg";
  sizeBytes: number;
  pageCount: number;
  sha256: string;
  createdAt: string;
  ownerId: string;
  access: Access;
};

export type PermissionEntry = {
  userId: string;
  email: string;
  displayName: string;
  level: AccessLevel;
  grantedById: string;
  grantedAt: string;
};

export type AdminEntry = { userId: string; email: string; displayName: string; since: string };

// Present only when the server says the caller can manage the document.
export type DocumentDetails = {
  document: DocumentSummary;
  permissions?: PermissionEntry[];
  admins?: AdminEntry[];
};

export type AuditOutcome = "SUCCESS" | "DENIED" | "FAILED" | "NOOP";

export type DocumentAuditEntry = {
  seq: string;
  occurredAt: string;
  actorId: string | null;
  targetUserId: string | null;
  action: string;
  outcome: AuditOutcome;
};

export type AdminAuditEntry = DocumentAuditEntry & {
  documentId: string | null;
  ip: string | null;
  metadata: Record<string, unknown>;
  keyId: string;
  prevHash: string;
  hash: string;
};

export type ViewSession = { id: string; pageCount: number; expiresAt: string; pageUrl: string };

export type VerificationReport = {
  ok: boolean;
  chain: { ok: boolean; entries: number; headSeq: string; headHash: string; problem?: { seq: string; reason: string } };
  anchors: { ok: boolean; anchors: number; latestSeq: string | null; problems: string[]; unlogged: string[] };
};

export type AnchorResult = { outcome: "SUCCESS" | "NOOP"; anchor?: { seq: string; hash: string; anchoredAt: string } };
