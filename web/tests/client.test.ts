import { describe, expect, it, vi } from "vitest";
import { ApiError, describeError, request, setCsrfToken, setUnauthorizedHandler } from "../src/api/client";
import { admin, auth, documents, sharing, viewer } from "../src/api/endpoints";
import { CSRF, calls, callsTo, json, mockApi } from "./helpers";

describe("API client: cookies, CSRF and caching", () => {
  it("sends the session cookie (credentials: include) and asks for no-store on every request", async () => {
    mockApi({ "GET /api/documents": json(200, { documents: [] }) });
    await documents.list();
    expect(calls[0]).toMatchObject({ credentials: "include", cache: "no-store" });
  });

  it("sends X-CSRF-Token on state-changing requests only, and only after login provided one", async () => {
    mockApi({
      "POST /api/auth/login": json(200, { user: { id: "u" }, csrfToken: CSRF }),
      "GET /api/documents": json(200, { documents: [] }),
      "PUT /api/documents/d/permissions": json(200, { changed: true, level: "VIEW" }),
      "DELETE /api/documents/d/permissions/u": json(200, { changed: true }),
      "POST /api/documents/d/views": json(201, { view: { id: "v", pageCount: 1, expiresAt: "", pageUrl: "" } }),
    });
    setCsrfToken(null);
    await sharing.share("d", "a@b.co", "VIEW").catch(() => undefined);
    expect(callsTo("PUT", "/api/documents/d/permissions")[0]!.headers["X-CSRF-Token"]).toBeUndefined(); // nothing to send yet

    await auth.login({ email: "a@b.co", password: "x" });
    await documents.list();
    await sharing.share("d", "a@b.co", "VIEW");
    await sharing.revoke("d", "u");
    await viewer.start("d");
    expect(callsTo("GET", "/api/documents")[0]!.headers["X-CSRF-Token"]).toBeUndefined();
    expect(callsTo("PUT", "/api/documents/d/permissions")[1]!.headers["X-CSRF-Token"]).toBe(CSRF);
    expect(callsTo("DELETE", "/api/documents/d/permissions/u")[0]!.headers["X-CSRF-Token"]).toBe(CSRF);
    expect(callsTo("POST", "/api/documents/d/views")[0]!.headers["X-CSRF-Token"]).toBe(CSRF);
  });

  it("keeps the CSRF token and everything else out of web storage", async () => {
    const set = vi.spyOn(Storage.prototype, "setItem");
    mockApi({ "POST /api/auth/login": json(200, { user: { id: "u" }, csrfToken: CSRF }) });
    await auth.login({ email: "a@b.co", password: "x" });
    expect(set).not.toHaveBeenCalled();
    expect(localStorage.length + sessionStorage.length).toBe(0);
  });

  it("logout clears the in-memory token even if the request fails", async () => {
    mockApi({ "POST /api/auth/login": json(200, { user: {}, csrfToken: CSRF }), "POST /api/auth/logout": json(500, { error: "boom" }) });
    await auth.login({ email: "a@b.co", password: "x" });
    await expect(auth.logout()).rejects.toBeInstanceOf(ApiError);
    mockApi({ "PUT /api/documents/d/admins": json(200, { changed: true }) });
    await sharing.appointAdmin("d", "a@b.co");
    expect(calls.at(-1)!.headers["X-CSRF-Token"]).toBeUndefined();
  });
});

describe("API client: errors", () => {
  it("turns a network failure into status 0 with a friendly message", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))));
    await expect(documents.list()).rejects.toMatchObject({ status: 0, message: expect.stringMatching(/Cannot reach the server/) });
  });

  it("keeps field errors, Retry-After and the error body", async () => {
    mockApi({
      "POST /api/auth/register": json(400, { error: "Validation failed", fields: { email: "Enter a valid email address" } }),
      "POST /api/auth/login": json(429, { error: "Too many attempts. Try again later." }, { "Retry-After": "120" }),
    });
    await expect(auth.register({ email: "x", displayName: "x", password: "y" })).rejects.toMatchObject({ status: 400, fields: { email: "Enter a valid email address" } });
    const error = (await auth.login({ email: "a@b.co", password: "x" }).catch((e) => e)) as ApiError;
    expect(error.retryAfterSeconds).toBe(120);
    expect(describeError(error)).toMatch(/2 minutes/);
  });

  it("tolerates a non-JSON error body", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>bad gateway</html>", { status: 502 })));
    await expect(documents.list()).rejects.toMatchObject({ status: 502 });
  });

  it("calls the unauthorized handler on 401, except for login/register/me which own their 401s", async () => {
    const handler = vi.fn();
    setUnauthorizedHandler(handler);
    mockApi({
      "GET /api/documents": json(401, { error: "Authentication required" }),
      "POST /api/auth/login": json(401, { error: "Invalid email or password" }),
      "GET /api/auth/me": json(401, { error: "Authentication required" }),
    });
    await documents.list().catch(() => undefined);
    expect(handler).toHaveBeenCalledTimes(1);
    await auth.login({ email: "a@b.co", password: "x" }).catch(() => undefined);
    await auth.me().catch(() => undefined);
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("describeError gives distinct, safe sentences", () => {
    expect(describeError(new ApiError(403, "Forbidden"))).toMatch(/permission/);
    expect(describeError(new ApiError(404, "Not found"))).toMatch(/no longer have access/);
    expect(describeError(new ApiError(413, "x"))).toMatch(/10 MB/);
    expect(describeError(new ApiError(500, "Internal server error"))).toMatch(/server had a problem/);
    expect(describeError(new Error("secret internals"))).not.toMatch(/secret/);
  });

  it("an aborted request is reported as AbortError, not as a network failure", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new DOMException("aborted", "AbortError"))));
    await expect(request("/api/documents")).rejects.toMatchObject({ name: "AbortError" });
  });

  it("admin.verify returns the report even when the server answers 409 (broken chain)", async () => {
    const report = { ok: false, chain: { ok: false, entries: 5, headSeq: "5", headHash: "x", problem: { seq: "3", reason: "bad" } }, anchors: { ok: true, anchors: 0, latestSeq: null, problems: [], unlogged: [] } };
    mockApi({ "POST /api/admin/audit/verify": json(409, report) });
    expect((await admin.verify()).chain.problem?.seq).toBe("3");
  });
});
