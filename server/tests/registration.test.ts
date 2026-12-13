import { randomUUID } from "node:crypto";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import {
  PASSWORD, TEST_DOMAIN, db, makeApp, owner, post, setCookieHeaders, useAuthTestLifecycle,
} from "./authHelpers.js";

useAuthTestLifecycle();

const email = () => `${randomUUID()}@${TEST_DOMAIN}`;
const valid = (overrides: Record<string, unknown> = {}) => ({
  email: email(),
  displayName: "Ada Lovelace",
  password: PASSWORD,
  ...overrides,
});

let app: ReturnType<typeof makeApp>;
beforeEach(() => {
  app = makeApp();
});

describe("registration", () => {
  it("creates an account and returns only public fields", async () => {
    const body = valid();
    const res = await post(app, "/api/auth/register").send(body);

    expect(res.status).toBe(201);
    expect(Object.keys(res.body)).toEqual(["user"]);
    expect(res.body.user).toEqual({ id: expect.any(String), email: body.email, displayName: "Ada Lovelace", role: "USER" });
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|argon2|password/i);
  });

  it("does not log the new user in", async () => {
    const res = await post(app, "/api/auth/register").send(valid());
    expect(setCookieHeaders(res)).toEqual([]);
    expect(res.body).not.toHaveProperty("csrfToken");
    expect(await (await owner()).query('SELECT 1 FROM sessions WHERE "userId" = $1', [res.body.user.id])).toHaveProperty("rowCount", 0);
  });

  it("stores an Argon2id hash and never the password", async () => {
    const body = valid();
    const res = await post(app, "/api/auth/register").send(body);

    const row = (await (await owner()).query("SELECT * FROM users WHERE id = $1", [res.body.user.id])).rows[0];
    expect(row.passwordHash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(JSON.stringify(row)).not.toContain(body.password);
  });

  it("normalises the email: trimmed and lower case", async () => {
    const plain = email();
    const res = await post(app, "/api/auth/register").send(valid({ email: `  ${plain.toUpperCase()}  ` }));
    expect(res.status).toBe(201);
    expect(res.body.user.email).toBe(plain);
  });

  it("rejects a duplicate email, whatever its case", async () => {
    const body = valid();
    expect((await post(app, "/api/auth/register").send(body)).status).toBe(201);

    const again = await post(app, "/api/auth/register").send({ ...body, email: body.email.toUpperCase() });
    expect(again.status).toBe(409);
    expect(again.body).toEqual({ error: "An account with this email already exists" });
  });

  it("handles two simultaneous registrations of one email: one wins, one gets 409", async () => {
    const body = valid();
    const results = await Promise.all([
      post(app, "/api/auth/register").send(body),
      post(app, "/api/auth/register").send(body),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
  });
});

describe("registration validation", () => {
  it.each([
    ["a missing email", { email: undefined }, "email"],
    ["an invalid email", { email: "not-an-email" }, "email"],
    ["an email longer than 254 characters", { email: `${"a".repeat(250)}@${TEST_DOMAIN}` }, "email"],
    ["a missing name", { displayName: undefined }, "displayName"],
    ["a blank name", { displayName: "   " }, "displayName"],
    ["a name over 80 characters", { displayName: "x".repeat(81) }, "displayName"],
    ["a name with a control character", { displayName: "Ada\u0000Lovelace" }, "displayName"],
    ["a name with a bidirectional override", { displayName: "Ada ‮gnol" }, "displayName"],
    ["a 14-character password", { password: "a".repeat(14) }, "password"],
    ["a 129-character password", { password: "a".repeat(129) }, "password"],
    ["a non-string password", { password: 123456789012345 }, "password"],
  ])("rejects %s", async (_name, change, field) => {
    const res = await post(app, "/api/auth/register").send(valid(change));
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("Validation failed");
    expect(res.body.fields).toHaveProperty(field);
  });

  it("accepts the 15 and 128 character limits", async () => {
    expect((await post(app, "/api/auth/register").send(valid({ password: "a".repeat(15) }))).status).toBe(201);
    expect((await post(app, "/api/auth/register").send(valid({ password: "b".repeat(128) }))).status).toBe(201);
  });

  it("rejects a password equal to the email address", async () => {
    const address = `${"x".repeat(10)}@${TEST_DOMAIN}`;
    const res = await post(app, "/api/auth/register").send(valid({ email: address, password: address }));
    expect(res.status).toBe(400);
    expect(res.body.fields).toHaveProperty("password");
  });

  it("does not echo the submitted password in an error", async () => {
    const res = await post(app, "/api/auth/register").send(valid({ password: "short" }));
    expect(JSON.stringify(res.body)).not.toContain("short");
  });

  it.each([
    ["role", { role: "ADMIN" }],
    ["id", { id: randomUUID() }],
    ["status", { status: "DISABLED" }],
    ["userId", { userId: randomUUID() }],
    ["passwordHash", { passwordHash: "$argon2id$v=19$m=1,t=1,p=1$YQ$YQ" }],
  ])("rejects a client-supplied %s and creates nothing", async (_name, extra) => {
    const body = valid(extra);
    const res = await post(app, "/api/auth/register").send(body);

    expect(res.status).toBe(400);
    expect(Object.values(res.body.fields)).toContain("Unexpected field");
    expect(await db.user.count({ where: { email: body.email } })).toBe(0);
  });

  it("rejects an empty body and a non-JSON body", async () => {
    expect((await post(app, "/api/auth/register")).status).toBe(400);
    const text = await post(app, "/api/auth/register").set("Content-Type", "text/plain").send("hello");
    expect(text.status).toBe(400);
  });
});

describe("registration rate limit", () => {
  it("allows 10 registrations per hour from one address, then answers 429", async () => {
    for (let i = 0; i < 10; i++) {
      expect((await post(app, "/api/auth/register").send(valid())).status).toBe(201);
    }
    const blocked = await post(app, "/api/auth/register").send(valid());
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(0);
  });
});

describe("registration origin check", () => {
  it("rejects a request without our Origin and creates nothing", async () => {
    const body = valid();
    const res = await request(app).post("/api/auth/register").send(body);
    expect(res.status).toBe(403);
    expect(await db.user.count({ where: { email: body.email } })).toBe(0);
  });
});
