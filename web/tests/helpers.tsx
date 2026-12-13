// A fake server at the network boundary. Every test states exactly which routes exist; a request to any
// other route is recorded and fails the test, so the UI cannot quietly call an endpoint the tests do not know.
import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, vi } from "vitest";
import { App } from "../src/App";
import { AuthProvider } from "../src/auth/AuthContext";
import type { AdminEntry, DocumentSummary, PermissionEntry, User } from "../src/api/types";

export type Call = { method: string; path: string; headers: Record<string, string>; body: unknown; credentials?: RequestCredentials; cache?: RequestCache };
export type Mocked = { status: number; body?: unknown; headers?: Record<string, string>; blob?: Blob };
export type Route = Mocked | ((call: Call) => Mocked | Promise<Mocked>);

export const json = (status: number, body?: unknown, headers?: Record<string, string>): Mocked => ({ status, body, headers });
export const png = (): Mocked => ({ status: 200, blob: new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: "image/png" }) });

export const calls: Call[] = [];
const unhandled: string[] = [];
afterEach(() => {
  const missed = [...unhandled];
  calls.length = 0;
  unhandled.length = 0;
  expect(missed, "requests with no mocked route").toEqual([]);
});

export const callsTo = (method: string, pattern: string | RegExp) =>
  calls.filter((c) => c.method === method && (typeof pattern === "string" ? c.path === pattern : pattern.test(c.path)));

export function mockApi(routes: Record<string, Route>) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      const call: Call = {
        method,
        path,
        headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>)),
        body: typeof init?.body === "string" ? JSON.parse(init.body) : init?.body,
        credentials: init?.credentials,
        cache: init?.cache,
      };
      calls.push(call);
      const route = routes[`${method} ${path.split("?")[0]}`];
      if (!route) {
        unhandled.push(`${method} ${path}`);
        return new Response(JSON.stringify({ error: "unmocked" }), { status: 599 });
      }
      const result = typeof route === "function" ? await route(call) : route;
      if (result.blob) return new Response(result.blob, { status: result.status, headers: result.headers });
      if (result.status === 204 || result.body === undefined) return new Response(null, { status: result.status, headers: result.headers });
      return new Response(JSON.stringify(result.body), { status: result.status, headers: { "Content-Type": "application/json", ...result.headers } });
    }),
  );
}

export function renderApp(route = "/") {
  return render(
    <MemoryRouter initialEntries={[route]}>
      <AuthProvider>
        <App />
      </AuthProvider>
    </MemoryRouter>,
  );
}

// ---- fixtures ----
export const alice: User = { id: "11111111-1111-4111-8111-111111111111", email: "alice@example.com", displayName: "Alice", role: "USER" };
export const bob: User = { id: "22222222-2222-4222-8222-222222222222", email: "bob@example.com", displayName: "Bob", role: "USER" };
export const root: User = { id: "33333333-3333-4333-8333-333333333333", email: "root@example.com", displayName: "Root", role: "ADMIN" };
export const CSRF = "csrf-token-abc";

export const signedIn = (user: User): Record<string, Route> => ({ "GET /api/auth/me": json(200, { user, csrfToken: CSRF }) });
export const signedOut: Record<string, Route> = { "GET /api/auth/me": json(401, { error: "Authentication required" }) };

export const DOC_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

export const doc = (over: Partial<DocumentSummary> = {}): DocumentSummary => ({
  id: DOC_ID,
  name: "contract.pdf",
  mimeType: "application/pdf",
  sizeBytes: 2048,
  pageCount: 3,
  sha256: "ab".repeat(32),
  createdAt: "2026-12-10T05:00:00.000Z",
  ownerId: alice.id,
  access: { relationship: "owner", level: null, canView: true, canDownload: true, canManage: true },
  ...over,
});

export const asViewer = (level: "VIEW" | "DOWNLOAD") =>
  doc({ ownerId: bob.id, access: { relationship: "shared", level, canView: true, canDownload: level === "DOWNLOAD", canManage: false } });
export const asDelegatedAdmin = () =>
  doc({ ownerId: bob.id, access: { relationship: "admin", level: null, canView: false, canDownload: false, canManage: true } });

export const perm = (over: Partial<PermissionEntry> = {}): PermissionEntry => ({
  userId: bob.id, email: bob.email, displayName: "Bob", level: "VIEW", grantedById: alice.id, grantedAt: "2026-12-10T05:10:00.000Z", ...over,
});
export const adminEntry = (): AdminEntry => ({ userId: root.id, email: root.email, displayName: "Root", since: "2026-12-10T05:20:00.000Z" });
