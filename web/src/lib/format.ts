export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export const formatDateTime = (iso: string): string =>
  new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

export const typeLabel = (mime: string): string => (mime === "application/pdf" ? "PDF" : mime === "image/png" ? "PNG" : mime === "image/jpeg" ? "JPEG" : mime);

export const shortId = (id: string): string => id.slice(0, 8);

// Readable names for audit actions.
export const ACTION_LABELS: Record<string, string> = {
  USER_REGISTERED: "Account registered",
  LOGIN: "Sign-in",
  LOGOUT: "Sign-out",
  USER_STATUS_CHANGED: "Account status changed",
  ADMIN_ROLE_GRANTED: "Admin role changed",
  DOCUMENT_UPLOADED: "Document uploaded",
  DOCUMENT_VIEWED: "Document viewed",
  DOCUMENT_DOWNLOADED: "Document downloaded",
  DOCUMENT_DELETED: "Document deleted",
  SHARE_SET: "Access shared or changed",
  SHARE_REVOKED: "Access revoked",
  DOCUMENT_ADMIN_ADDED: "Admin appointed",
  DOCUMENT_ADMIN_REMOVED: "Admin removed",
  AUDIT_VERIFIED: "Audit log verified",
  AUDIT_ANCHORED: "Audit anchor written",
  DOCUMENT_METADATA_READ: "Details requested",
  AUDIT_READ: "Audit log requested",
};
