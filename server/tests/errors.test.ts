import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Db } from "../src/db/prisma.js";
import {
  PASSWORD, TEST_DOMAIN, asUser, loginRequest, makeApp, post, seedUser, signIn, useAuthTestLifecycle,
} from "./authHelpers.js";

useAuthTestLifecycle();
afterEach(() => vi.restoreAllMocks());

const app = makeApp();

describe("error handling", () => {
  it("answers malformed JSON with a generic 400", async () => {
    const res = await post(app, "/api/auth/login").set("Content-Type", "application/json").send("{oops");
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "Bad request" });
  });

  it("answers an oversized body with 413", async () => {
    const res = await post(app, "/api/auth/login").send({ email: `a@${TEST_DOMAIN}`, password: "x".repeat(20_000) });
    expect(res.status).toBe(413);
    expect(res.body).toEqual({ error: "Payload too large" });
  });

  it("hides internal errors: a database failure gives a generic 500 with no details", async () => {
    const broken = { user: { findUnique: async () => { throw new Error("secret connection string xyz"); } } } as unknown as Db;
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await loginRequest(makeApp({ db: broken }), `a@${TEST_DOMAIN}`);

    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: "Internal server error" });
    expect(JSON.stringify(res)).not.toContain("secret connection string");
    expect(log).toHaveBeenCalled(); // the detail goes to the server log only
  });

  it("does not turn a failed login into a server error", async () => {
    expect((await loginRequest(app, `nobody@${TEST_DOMAIN}`)).status).toBe(401);
  });
});

describe("security headers", () => {
  it.each([
    ["a successful login", async () => loginRequest(app, (await seedUser()).email)],
    ["a failed login", async () => loginRequest(app, `nobody@${TEST_DOMAIN}`)],
    ["an unauthorized request", async () => request(app).get("/api/auth/me")],
    ["a blocked cross-origin request", async () => request(app).post("/api/auth/login").set("Origin", "https://evil.example")],
  ])("are present on %s", async (_name, send) => {
    const { headers } = await send();
    expect(headers["cache-control"]).toBe("no-store");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(headers["strict-transport-security"]).toBeDefined();
    expect(headers["referrer-policy"]).toBe("no-referrer");
    expect(headers["x-powered-by"]).toBeUndefined();
    expect(headers["content-type"]).toMatch(/^application\/json/);
  });

  it("sets no CORS headers, so other sites cannot read responses", async () => {
    const session = await signIn(app);
    const res = await asUser(app, session).get("/api/auth/me").set("Origin", "https://evil.example");
    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
    expect(res.headers["access-control-allow-credentials"]).toBeUndefined();
  });
});

describe("secrets never leave the server", () => {
  it("no response body contains a password, a hash or a session token", async () => {
    const reg = await post(app, "/api/auth/register").send({ email: `leak@${TEST_DOMAIN}`, displayName: "Leak", password: PASSWORD });
    const user = await seedUser();
    const login = await loginRequest(app, user.email);
    const cookie = String(login.headers["set-cookie"]).split(";")[0]!.split("=")[1]!;
    const me = await request(app).get("/api/auth/me").set("Cookie", `__Host-tv_session=${cookie}`);

    for (const res of [reg, login, me]) {
      const text = JSON.stringify(res.body);
      expect(text).not.toContain(PASSWORD);
      expect(text).not.toContain(cookie);
      expect(text).not.toMatch(/argon2|passwordHash|tokenHash/i);
    }
  });
});
