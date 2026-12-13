import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { passwordHasher } from "../src/auth/passwords.js";
import { PASSWORD, TEST_DOMAIN, loginRequest, makeApp, seedUser, sessionRows, useAuthTestLifecycle } from "./authHelpers.js";

useAuthTestLifecycle();
afterEach(() => vi.restoreAllMocks());

const wrong = "definitely not the password";
const unknownEmail = () => `${randomUUID()}@${TEST_DOMAIN}`;

describe("login rate limit per account (10 attempts / 15 minutes)", () => {
  it("blocks the 11th attempt with 429 and Retry-After, even with the right password", async () => {
    const app = makeApp();
    const user = await seedUser();

    for (let i = 0; i < 10; i++) expect((await loginRequest(app, user.email, wrong)).status).toBe(401);

    const blocked = await loginRequest(app, user.email, PASSWORD);
    expect(blocked.status).toBe(429);
    expect(blocked.body).toEqual({ error: "Too many attempts. Try again later." });
    const retry = Number(blocked.headers["retry-after"]);
    expect(retry).toBeGreaterThan(0);
    expect(retry).toBeLessThanOrEqual(900);
    expect(await sessionRows(user.id)).toHaveLength(0);
  });

  it("does no password hashing for a blocked attempt", async () => {
    const app = makeApp();
    const user = await seedUser();
    for (let i = 0; i < 10; i++) await loginRequest(app, user.email, wrong);

    const spy = vi.spyOn(passwordHasher, "verify");
    expect((await loginRequest(app, user.email, wrong)).status).toBe(429);
    expect(spy).not.toHaveBeenCalled();
  });

  it("lets the person in again once the 15-minute window has passed", async () => {
    let now = Date.now();
    const app = makeApp({ now: () => new Date(now) });
    const user = await seedUser();
    for (let i = 0; i < 11; i++) await loginRequest(app, user.email, wrong);
    expect((await loginRequest(app, user.email, PASSWORD)).status).toBe(429);

    now += 15 * 60_000 + 1000;
    expect((await loginRequest(app, user.email, PASSWORD)).status).toBe(200);
  });

  it("counts attempts on unknown emails too, so blocking does not reveal which accounts exist", async () => {
    const app = makeApp();
    const email = unknownEmail();
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) statuses.push((await loginRequest(app, email, wrong)).status);
    expect(statuses).toEqual([...Array(10).fill(401), 429]);
  });

  it("is reset by a successful login", async () => {
    const app = makeApp();
    const user = await seedUser();
    for (let i = 0; i < 9; i++) await loginRequest(app, user.email, wrong);
    expect((await loginRequest(app, user.email, PASSWORD)).status).toBe(200);
    for (let i = 0; i < 9; i++) expect((await loginRequest(app, user.email, wrong)).status).toBe(401);
  });

  it("does not block other accounts", async () => {
    const app = makeApp();
    const victim = await seedUser();
    const bystander = await seedUser();
    for (let i = 0; i < 11; i++) await loginRequest(app, victim.email, wrong);
    expect((await loginRequest(app, bystander.email, PASSWORD)).status).toBe(200);
  });
});

describe("login rate limit per IP address (20 attempts / 15 minutes)", () => {
  it("blocks the 21st attempt from one address but not from another", async () => {
    const app = makeApp({ env: { TRUST_PROXY: 1 } }); // read the address from X-Forwarded-For
    const attempt = (ip: string, email: string, password = wrong) =>
      loginRequest(app, email, password).set("X-Forwarded-For", ip);

    for (let i = 0; i < 20; i++) expect((await attempt("203.0.113.5", unknownEmail())).status).toBe(401);
    expect((await attempt("203.0.113.5", unknownEmail())).status).toBe(429);

    const user = await seedUser();
    expect((await attempt("203.0.113.6", user.email, PASSWORD)).status).toBe(200);
  });

  it("ignores X-Forwarded-For when no proxy is trusted, so it cannot be used to dodge the limit", async () => {
    const app = makeApp(); // TRUST_PROXY=0
    for (let i = 0; i < 20; i++) {
      await loginRequest(app, unknownEmail(), wrong).set("X-Forwarded-For", `198.51.100.${i}`);
    }
    const res = await loginRequest(app, unknownEmail(), wrong).set("X-Forwarded-For", "198.51.100.200");
    expect(res.status).toBe(429);
  });
});
