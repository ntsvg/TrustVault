import request from "supertest";
import { describe, expect, it } from "vitest";
import { createSessionService } from "../src/auth/sessionService.js";
import {
  COOKIE_NAME, ageSession, asUser, db, makeApp, minutesAgo, owner, seedUser, sessionRows, setCookieHeaders, signIn, useAuthTestLifecycle,
} from "./authHelpers.js";

useAuthTestLifecycle();

const app = makeApp();
const wasCleared = (headers: string[]) =>
  headers.some((h) => h.startsWith(`${COOKIE_NAME}=;`) && /Expires=Thu, 01 Jan 1970/i.test(h));

describe("/api/auth/me", () => {
  it("returns the signed-in user and a CSRF token, and nothing secret", async () => {
    const session = await signIn(app);
    const res = await asUser(app, session).get("/api/auth/me");

    expect(res.status).toBe(200);
    expect(Object.keys(res.body).sort()).toEqual(["csrfToken", "user"]);
    expect(Object.keys(res.body.user).sort()).toEqual(["displayName", "email", "id", "role"]);
    expect(res.body.user.id).toBe(session.user.id);
    expect(JSON.stringify(res.body)).not.toContain(session.token);
  });

  it("takes identity only from the session, never from headers or the query string", async () => {
    const alice = await signIn(app);
    const bob = await seedUser();

    const res = await request(app)
      .get(`/api/auth/me?userId=${bob.id}&user=${bob.id}`)
      .set("Cookie", alice.cookie)
      .set("X-User-Id", bob.id)
      .set("X-Forwarded-User", bob.email)
      .set("X-Auth-User", bob.id);

    expect(res.body.user.id).toBe(alice.user.id);
  });
});

describe("unauthorized access", () => {
  it("answers 401 without a cookie", async () => {
    const res = await request(app).get("/api/auth/me");
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: "Authentication required" });
  });

  it.each([
    ["a malformed cookie", `${COOKIE_NAME}=garbage`],
    ["a token of the wrong length", `${COOKIE_NAME}=${"a".repeat(42)}`],
    ["an empty cookie", `${COOKIE_NAME}=`],
    ["an unrelated cookie", "theme=dark"],
  ])("answers 401 for %s", async (_name, cookie) => {
    expect((await request(app).get("/api/auth/me").set("Cookie", cookie)).status).toBe(401);
  });

  it("answers 401 and clears the cookie for a well-formed token that does not exist", async () => {
    const res = await request(app).get("/api/auth/me").set("Cookie", `${COOKIE_NAME}=${"A".repeat(43)}`);
    expect(res.status).toBe(401);
    expect(wasCleared(setCookieHeaders(res))).toBe(true);
  });

  it("accepts the session only in the exact cookie name, and never as a bearer token", async () => {
    const session = await signIn(app);
    const weakName = await request(app).get("/api/auth/me").set("Cookie", `tv_session=${session.token}`);
    const bearer = await request(app).get("/api/auth/me").set("Authorization", `Bearer ${session.token}`);
    const query = await request(app).get(`/api/auth/me?token=${session.token}`);
    expect([weakName.status, bearer.status, query.status]).toEqual([401, 401, 401]);
  });
});

describe("session expiry", () => {
  it("expires after 30 minutes without use (idle timeout)", async () => {
    const session = await signIn(app);
    await ageSession(session.token, { lastSeenAt: minutesAgo(30, 5) });

    const res = await asUser(app, session).get("/api/auth/me");
    expect(res.status).toBe(401);
    expect(wasCleared(setCookieHeaders(res))).toBe(true);
    expect(await sessionRows(session.user.id)).toHaveLength(0); // the dead row is deleted
  });

  it("stays valid just inside the idle limit", async () => {
    const session = await signIn(app);
    await ageSession(session.token, { lastSeenAt: minutesAgo(29, 30) });
    expect((await asUser(app, session).get("/api/auth/me")).status).toBe(200);
  });

  it("is extended by activity: use refreshes the idle clock", async () => {
    const session = await signIn(app);
    await ageSession(session.token, { lastSeenAt: minutesAgo(20) });
    expect((await asUser(app, session).get("/api/auth/me")).status).toBe(200);

    const [row] = await sessionRows(session.user.id);
    expect(Date.now() - row!.lastSeenAt.getTime()).toBeLessThan(10_000);
  });

  it("does not write to the database on every request", async () => {
    const session = await signIn(app);
    const recent = new Date(Date.now() - 10_000);
    await ageSession(session.token, { lastSeenAt: recent });
    await asUser(app, session).get("/api/auth/me");

    const [row] = await sessionRows(session.user.id);
    expect(row!.lastSeenAt.getTime()).toBe(recent.getTime());
  });

  it("expires after 8 hours however active the session is (absolute timeout)", async () => {
    const session = await signIn(app);
    const now = Date.now();
    await ageSession(session.token, {
      createdAt: new Date(now - 8 * 3600_000 - 60_000),
      expiresAt: new Date(now - 60_000),
      lastSeenAt: new Date(now), // used a moment ago, but too old overall
    });

    const res = await asUser(app, session).get("/api/auth/me");
    expect(res.status).toBe(401);
    expect(wasCleared(setCookieHeaders(res))).toBe(true);
    expect(await sessionRows(session.user.id)).toHaveLength(0);
  });

  it("rejects an expired session on a POST as well, before any CSRF or action", async () => {
    const session = await signIn(app);
    await ageSession(session.token, { lastSeenAt: minutesAgo(31) });
    expect((await asUser(app, session).post("/api/auth/logout")).status).toBe(401);
  });

  it("rejects the session of an account that has since been disabled", async () => {
    const session = await signIn(app);
    await (await owner()).query("UPDATE users SET status = 'DISABLED' WHERE id = $1", [session.user.id]);
    expect((await asUser(app, session).get("/api/auth/me")).status).toBe(401);
    expect(await sessionRows(session.user.id)).toHaveLength(0);
  });

  it("follows the application clock, so a clock set 31 minutes ahead expires the session", async () => {
    let offset = 0;
    const clockApp = makeApp({ now: () => new Date(Date.now() + offset) });
    const session = await signIn(clockApp);
    expect((await asUser(clockApp, session).get("/api/auth/me")).status).toBe(200);
    offset = 31 * 60_000;
    expect((await asUser(clockApp, session).get("/api/auth/me")).status).toBe(401);
  });
});

describe("session purge", () => {
  it("deletes only expired sessions", async () => {
    const live = await signIn(app);
    const idle = await signIn(app);
    const old = await signIn(app);
    const now = Date.now();
    await ageSession(idle.token, { lastSeenAt: minutesAgo(45) });
    await ageSession(old.token, { createdAt: new Date(now - 9 * 3600_000), expiresAt: new Date(now - 3600_000) });

    const removed = await createSessionService(db, () => new Date()).purgeExpired();
    expect(removed).toBeGreaterThanOrEqual(2);
    expect(await sessionRows(live.user.id)).toHaveLength(1);
    expect(await sessionRows(idle.user.id)).toHaveLength(0);
    expect(await sessionRows(old.user.id)).toHaveLength(0);
  });
});
