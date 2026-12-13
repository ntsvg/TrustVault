import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { passwordHasher } from "../src/auth/passwords.js";
import {
  COOKIE_NAME, ORIGIN, PASSWORD, TEST_DOMAIN, asUser, expectedCsrf, loginRequest, makeApp, owner, post, seedUser,
  sessionFrom, sessionRows, setCookieHeaders, sha256, signIn, useAuthTestLifecycle,
} from "./authHelpers.js";

useAuthTestLifecycle();

let app: ReturnType<typeof makeApp>;
beforeEach(() => {
  app = makeApp();
});
afterEach(() => vi.restoreAllMocks());

describe("successful login", () => {
  it("returns the user and a CSRF token, and sets the session cookie", async () => {
    const user = await seedUser();
    const res = await loginRequest(app, user.email);

    expect(res.status).toBe(200);
    expect(res.body.user).toEqual({ id: user.id, email: user.email, displayName: "Test User", role: "USER" });
    const session = sessionFrom(res, user);
    expect(res.body.csrfToken).toBe(expectedCsrf(session.token));
  });

  it("sets a cookie that is HttpOnly, Secure, SameSite=Lax, host-only and 8 hours long", async () => {
    const user = await seedUser();
    const res = await loginRequest(app, user.email);
    const header = setCookieHeaders(res).find((c) => c.startsWith(`${COOKIE_NAME}=`))!;

    expect(COOKIE_NAME.startsWith("__Host-")).toBe(true);
    expect(header).toMatch(/;\s*HttpOnly/i);
    expect(header).toMatch(/;\s*Secure/i);
    expect(header).toMatch(/;\s*SameSite=Lax/i);
    expect(header).toMatch(/;\s*Path=\//i);
    expect(header).toMatch(/;\s*Max-Age=28800/i);
    expect(header).not.toMatch(/Domain=/i);
  });

  it("never puts the session token in the response body", async () => {
    const user = await seedUser();
    const res = await loginRequest(app, user.email);
    const { token } = sessionFrom(res, user);
    expect(JSON.stringify(res.body)).not.toContain(token);
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|tokenHash|session/i);
  });

  it("stores only the SHA-256 of the token, with an 8-hour absolute expiry", async () => {
    const user = await seedUser();
    const session = sessionFrom(await loginRequest(app, user.email), user);

    const rows = await sessionRows(user.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.tokenHash).toBe(sha256(session.token));
    expect(rows[0]!.expiresAt.getTime() - rows[0]!.createdAt.getTime()).toBe(8 * 60 * 60 * 1000);

    // The raw token must appear nowhere in the table.
    const dump = await (await owner()).query("SELECT row_to_json(s)::text AS row FROM sessions s");
    expect(dump.rows.some((r) => r.row.includes(session.token))).toBe(false);
  });

  it("accepts the email in any case, with spaces around it", async () => {
    const user = await seedUser();
    const res = await loginRequest(app, `  ${user.email.toUpperCase()} `);
    expect(res.status).toBe(200);
  });

  it("issues a different token on every login", async () => {
    const user = await seedUser();
    const first = sessionFrom(await loginRequest(app, user.email), user);
    const second = sessionFrom(await loginRequest(app, user.email), user);
    expect(first.token).not.toBe(second.token);
    expect(first.csrf).not.toBe(second.csrf);
    expect(await sessionRows(user.id)).toHaveLength(2);
  });

  it("replaces a session cookie the browser already holds (no session fixation)", async () => {
    const user = await seedUser();
    const old = await signIn(app, user);

    const res = await request(app)
      .post("/api/auth/login")
      .set("Origin", ORIGIN)
      .set("Cookie", old.cookie)
      .send({ email: user.email, password: PASSWORD });
    const fresh = sessionFrom(res, user);

    expect(fresh.token).not.toBe(old.token);
    expect(await sessionRows(user.id)).toHaveLength(1);
    expect((await asUser(app, old).get("/api/auth/me")).status).toBe(401);
    expect((await asUser(app, fresh).get("/api/auth/me")).status).toBe(200);
  });
});

describe("invalid credentials", () => {
  async function failures() {
    const user = await seedUser();
    const disabled = await seedUser({ status: "DISABLED" });
    return {
      wrongPassword: await loginRequest(app, user.email, "not the right password"),
      unknownEmail: await loginRequest(app, `${randomUUID()}@${TEST_DOMAIN}`),
      disabledAccount: await loginRequest(app, disabled.email, disabled.password), // correct password!
    };
  }

  it("answers 401 with no session for a wrong password, an unknown email and a disabled account", async () => {
    const { wrongPassword, unknownEmail, disabledAccount } = await failures();
    for (const res of [wrongPassword, unknownEmail, disabledAccount]) {
      expect(res.status).toBe(401);
      expect(setCookieHeaders(res)).toEqual([]);
      expect(res.body).not.toHaveProperty("csrfToken");
    }
  });

  it("gives the same answer in all three cases, so nothing about the account is revealed", async () => {
    const { wrongPassword, unknownEmail, disabledAccount } = await failures();
    expect(unknownEmail.body).toEqual(wrongPassword.body);
    expect(disabledAccount.body).toEqual(wrongPassword.body);
    expect(wrongPassword.body).toEqual({ error: "Invalid email or password" });
  });

  it("does not create a session for a disabled account", async () => {
    const disabled = await seedUser({ status: "DISABLED" });
    await loginRequest(app, disabled.email, disabled.password);
    expect(await sessionRows(disabled.id)).toHaveLength(0);
  });

  it("still runs a full password verification for an unknown email (against a dummy hash)", async () => {
    const spy = vi.spyOn(passwordHasher, "verify");
    await loginRequest(app, `${randomUUID()}@${TEST_DOMAIN}`);

    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]![0]).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
  });

  it("verifies exactly once for a known email too", async () => {
    const user = await seedUser();
    const spy = vi.spyOn(passwordHasher, "verify");
    await loginRequest(app, user.email, "wrong password entirely");
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["a missing password", { email: "a@b.co" }],
    ["an empty password", { email: "a@b.co", password: "" }],
    ["an invalid email", { email: "nope", password: "whatever" }],
    ["a huge password", { email: "a@b.co", password: "x".repeat(5000) }],
    ["an unexpected field", { email: "a@b.co", password: "whatever", userId: randomUUID() }],
    ["a non-string password", { email: "a@b.co", password: { $ne: "" } }],
  ])("rejects %s with 400", async (_name, body) => {
    const res = await post(app, "/api/auth/login").send(body); // not loginRequest: it adds its own body
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("Validation failed");
  });
});
