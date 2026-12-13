import request from "supertest";
import { describe, expect, it } from "vitest";
import { COOKIE_NAME, ORIGIN, asUser, makeApp, seedUser, sessionRows, setCookieHeaders, signIn, useAuthTestLifecycle } from "./authHelpers.js";

useAuthTestLifecycle();

const app = makeApp();

describe("logout", () => {
  it("ends the current session, clears the cookie and answers 204", async () => {
    const session = await signIn(app);
    const res = await asUser(app, session).post("/api/auth/logout");

    expect(res.status).toBe(204);
    expect(res.text).toBe("");
    const cleared = setCookieHeaders(res).find((h) => h.startsWith(`${COOKIE_NAME}=;`));
    expect(cleared).toMatch(/Expires=Thu, 01 Jan 1970/i);
    expect(cleared).toMatch(/HttpOnly/i);
    expect(cleared).toMatch(/Secure/i);
    expect(await sessionRows(session.user.id)).toHaveLength(0);
  });

  it("makes the old cookie useless immediately", async () => {
    const session = await signIn(app);
    await asUser(app, session).post("/api/auth/logout");
    expect((await asUser(app, session).get("/api/auth/me")).status).toBe(401);
  });

  it("leaves the user's other sessions alone", async () => {
    const user = await seedUser();
    const laptop = await signIn(app, user);
    const phone = await signIn(app, user);

    await asUser(app, laptop).post("/api/auth/logout");
    expect((await asUser(app, laptop).get("/api/auth/me")).status).toBe(401);
    expect((await asUser(app, phone).get("/api/auth/me")).status).toBe(200);
  });

  it("answers 401 when nobody is signed in", async () => {
    expect((await request(app).post("/api/auth/logout").set("Origin", ORIGIN)).status).toBe(401);
  });

  it("answers 401 a second time with the same cookie", async () => {
    const session = await signIn(app);
    await asUser(app, session).post("/api/auth/logout");
    expect((await asUser(app, session).post("/api/auth/logout")).status).toBe(401);
  });
});

describe("logout from all sessions", () => {
  it("ends every session of this user and no one else's", async () => {
    const user = await seedUser();
    const [one, two, three] = [await signIn(app, user), await signIn(app, user), await signIn(app, user)];
    const other = await signIn(app);

    const res = await asUser(app, one).post("/api/auth/logout-all");
    expect(res.status).toBe(204);
    expect(setCookieHeaders(res).some((h) => h.startsWith(`${COOKIE_NAME}=;`))).toBe(true);

    expect(await sessionRows(user.id)).toHaveLength(0);
    for (const session of [one, two, three]) {
      expect((await asUser(app, session).get("/api/auth/me")).status).toBe(401);
    }
    expect((await asUser(app, other).get("/api/auth/me")).status).toBe(200);
    expect(await sessionRows(other.user.id)).toHaveLength(1);
  });

  it("ignores a userId in the body: it only ever affects the caller", async () => {
    const attacker = await signIn(app);
    const victim = await signIn(app);

    const res = await asUser(app, attacker)
      .post("/api/auth/logout-all")
      .set("X-User-Id", victim.user.id)
      .send({ userId: victim.user.id });

    expect(res.status).toBe(204);
    expect((await asUser(app, victim).get("/api/auth/me")).status).toBe(200);
    expect(await sessionRows(attacker.user.id)).toHaveLength(0);
  });

  it("requires a signed-in user", async () => {
    expect((await request(app).post("/api/auth/logout-all").set("Origin", ORIGIN)).status).toBe(401);
  });
});
