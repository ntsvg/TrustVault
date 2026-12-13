// Typed wrappers for the existing Module 3 routes. No endpoint here is invented: each one is
// listed in docs/MODULE-3.md and implemented in server/src.
import { ApiError, request, requestBlob, setCsrfToken, upload } from "./client";
import type {
  AccessLevel,
  AdminAuditEntry,
  AnchorResult,
  DocumentAuditEntry,
  DocumentDetails,
  DocumentSummary,
  User,
  VerificationReport,
  ViewSession,
} from "./types";

const enc = encodeURIComponent;

export const auth = {
  register: (body: { email: string; displayName: string; password: string }) =>
    request<{ user: User }>("/api/auth/register", { method: "POST", body, ownsAuthErrors: true }),

  login: async (body: { email: string; password: string }) => {
    const result = await request<{ user: User; csrfToken: string }>("/api/auth/login", { method: "POST", body, ownsAuthErrors: true });
    setCsrfToken(result.csrfToken);
    return result.user;
  },

  // 401 here simply means "not signed in".
  me: async () => {
    const result = await request<{ user: User; csrfToken: string }>("/api/auth/me", { ownsAuthErrors: true });
    setCsrfToken(result.csrfToken);
    return result.user;
  },

  logout: async () => {
    try {
      await request<void>("/api/auth/logout", { method: "POST", body: {}, ownsAuthErrors: true });
    } finally {
      setCsrfToken(null);
    }
  },

  logoutAll: async () => {
    try {
      await request<void>("/api/auth/logout-all", { method: "POST", body: {}, ownsAuthErrors: true });
    } finally {
      setCsrfToken(null);
    }
  },
};

export const documents = {
  list: (signal?: AbortSignal) => request<{ documents: DocumentSummary[] }>("/api/documents", { signal }),
  get: (id: string, signal?: AbortSignal) => request<DocumentDetails>(`/api/documents/${enc(id)}`, { signal }),
  remove: (id: string) => request<{ deleted: boolean; purged: boolean }>(`/api/documents/${enc(id)}`, { method: "DELETE" }),
  trail: (id: string, signal?: AbortSignal) =>
    request<{ entries: DocumentAuditEntry[] }>(`/api/documents/${enc(id)}/audit?limit=100`, { signal }),

  upload: (file: File, onProgress: (fraction: number) => void, signal?: AbortSignal) => {
    const form = new FormData();
    form.append("file", file, file.name);
    return upload<{ document: DocumentSummary }>("/api/documents", form, onProgress, signal);
  },

  // The original bytes. The server allows this only with DOWNLOAD permission or ownership.
  download: (id: string) => requestBlob(`/api/documents/${enc(id)}/download`),
};

export const sharing = {
  share: (id: string, email: string, level: AccessLevel) =>
    request<{ changed: boolean; level: AccessLevel }>(`/api/documents/${enc(id)}/permissions`, { method: "PUT", body: { email, level } }),
  revoke: (id: string, userId: string) =>
    request<{ changed: boolean }>(`/api/documents/${enc(id)}/permissions/${enc(userId)}`, { method: "DELETE" }),
  appointAdmin: (id: string, email: string) =>
    request<{ changed: boolean }>(`/api/documents/${enc(id)}/admins`, { method: "PUT", body: { email } }),
  removeAdmin: (id: string, adminId: string) =>
    request<{ changed: boolean }>(`/api/documents/${enc(id)}/admins/${enc(adminId)}`, { method: "DELETE" }),
};

export const viewer = {
  start: (id: string) => request<{ view: ViewSession }>(`/api/documents/${enc(id)}/views`, { method: "POST", body: {} }).then((r) => r.view),
  // A watermarked PNG, rendered by the server. Authorization is rechecked by the server on every call.
  page: (id: string, viewId: string, page: number, signal?: AbortSignal) =>
    requestBlob(`/api/documents/${enc(id)}/views/${enc(viewId)}/pages/${page}`, signal),
};

export const admin = {
  audit: (before?: string, signal?: AbortSignal) =>
    request<{ entries: AdminAuditEntry[] }>(`/api/admin/audit?limit=50${before ? `&before=${enc(before)}` : ""}`, { signal }),
  // The server answers 409 with the same report body when verification fails.
  verify: async (): Promise<VerificationReport> => {
    try {
      return await request<VerificationReport>("/api/admin/audit/verify", { method: "POST", body: {} });
    } catch (error) {
      if (error instanceof ApiError && error.status === 409 && error.body) return error.body as VerificationReport;
      throw error;
    }
  },
  anchor: () => request<AnchorResult>("/api/admin/audit/anchors", { method: "POST", body: {} }),
};
