import request from "supertest";
import { describe, expect, it } from "vitest";
import {
  ORIGIN, PASSWORD, asUser, expectedCsrf, makeApp, seedUser, sessionRows, setCookieHeaders, signIn, useAuthTestLifecycle,
} from "./authHelpers.js";

useAuthTestLifecycle();

const app = makeApp();

describe("CSRF layer 1: Origin check (all state-changing requests)", () => {
  it.each([
    ["a foreign origin", "https://evil.example"],
    ["the literal origin null", "null"],
    ["our origin with a trailing slash", `${ORIGIN}/`],
    ["our host on another port", "http://localhost:9999"],
    ["our origin over another scheme", ORIGIN.replace("http:", "https:")],
    ["a look-alike prefix", `${ORIGIN}.evil.example`],
  ])("rejects login from %s, creating no session", async (_name, origin) => {
    const user = await seedUser();
    const res = await request(app).post("/api/auth/login").set("Origin", origin).send({ email: user.email, password: PASSWORD });

    expect(res.status).toBe(403);
    expect(setCookieHeaders(res)).toEqual([]);
    expect(await sessionRows(user.id)).toHaveLength(0);
  });

  it("rejects a state-changing request with no Origin header", async () => {
    const user = await seedUser();
    const res = await request(app).post("/api/auth/login").send({ email: user.email, password: PASSWORD });
    expect(res.status).toBe(403);
  });

  it("rejects before the body is read: even malformed JSON from a foreign origin gets 403", async () => {
    const res = await request(app).post("/api/auth/login").set("Origin", "https://evil.example").set("Content-Type", "application/json").send("{oops");
    expect(res.status).toBe(403);
  });

  it("does not apply to safe methods", async () => {
    const session = await signIn(app);
    const res = await asUser(app, session).get("/api/auth/me").set("Origin", "https://evil.example");
    expect(res.status).toBe(200);
  });
});

describe("CSRF layer 2: token (all authenticated state-changing requests)", () => {
  const withoutToken = (s: { cookie: string }) => request(app).post("/api/auth/logout").set("Cookie", s.cookie).set("Origin", ORIGIN);

  it("rejects a missing token with 403 and does not perform the action", async () => {
    const session = await signIn(app);
    for (const path of ["/api/auth/logout", "/api/auth/logout-all"]) {
      const res = await request(app).post(path).set("Cookie", session.cookie).set("Origin", ORIGIN);
      expect(res.status).toBe(403);
      expect(res.body).toEqual({ error: "Invalid CSRF token" });
    }
    expect(await sessionRows(session.user.id)).toHaveLength(1);
    expect((await asUser(app, session).get("/api/auth/me")).status).toBe(200);
  });

  it.each([
    ["a wrong token", "x".repeat(43)],
    ["an empty token", ""],
    ["a truncated token", "abc"],
  ])("rejects %s", async (_name, value) => {
    const session = await signIn(app);
    const res = await withoutToken(session).set("X-CSRF-Token", value);
    expect(res.status).toBe(403);
    expect(await sessionRows(session.user.id)).toHaveLength(1);
  });

  it("rejects the session token itself used as a CSRF token", async () => {
    const session = await signIn(app);
    expect((await withoutToken(session).set("X-CSRF-Token", session.token)).status).toBe(403);
  });

  it("rejects a token that belongs to a different session", async () => {
    const alice = await signIn(app);
    const mallory = await signIn(app);
    const res = await withoutToken(alice).set("X-CSRF-Token", mallory.csrf);
    expect(res.status).toBe(403);
    expect(await sessionRows(alice.user.id)).toHaveLength(1);
  });

  it("rejects a token from an earlier session of the same user", async () => {
    const user = await seedUser();
    const first = await signIn(app, user);
    const second = await signIn(app, user);
    expect((await withoutToken(second).set("X-CSRF-Token", first.csrf)).status).toBe(403);
  });

  it("accepts the right token", async () => {
    const session = await signIn(app);
    expect((await asUser(app, session).post("/api/auth/logout")).status).toBe(204);
  });

  it("checks the session first: no cookie gives 401, not a CSRF error", async () => {
    const res = await request(app).post("/api/auth/logout").set("Origin", ORIGIN).set("X-CSRF-Token", "anything");
    expect(res.status).toBe(401);
  });

  it("derives the token as HMAC-SHA256 of the session token under the server secret", async () => {
    const session = await signIn(app);
    expect(session.csrf).toBe(expectedCsrf(session.token));
    const me = await asUser(app, session).get("/api/auth/me");
    expect(me.body.csrfToken).toBe(session.csrf);
  });

  it("gives every session a different token", async () => {
    const user = await seedUser();
    const [a, b] = [await signIn(app, user), await signIn(app, user)];
    expect(a.csrf).not.toBe(b.csrf);
  });
});
