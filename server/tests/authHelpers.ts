// Shared helpers for the authentication tests.
import { createHash, createHmac, randomUUID } from "node:crypto";
import type { Express } from "express";
import type pg from "pg";
import request from "supertest";
import { afterAll, beforeAll } from "vitest";
import { createApp } from "../src/app.js";
import type { Env } from "../src/config/env.js";
import { passwordHasher } from "../src/auth/passwords.js";
import type { Db } from "../src/db/prisma.js";
import { createPrisma } from "../src/db/prisma.js";
import { appUrl, connect, ownerUrl, testEnv, validEnv } from "./helpers.js";

export const ORIGIN = validEnv.APP_ORIGIN!;
export const PASSWORD = "correct horse battery staple";
export const COOKIE_NAME = "__Host-tv_session";
export const csrfSecret = Buffer.from(validEnv.CSRF_SECRET!, "base64");
export const TEST_DOMAIN = "auth-test.local";

export const db = createPrisma(appUrl);
let ownerClient: pg.Client | undefined;
export const owner = async (): Promise<pg.Client> => (ownerClient ??= await connect(ownerUrl));

export const sha256 = (value: string): string => createHash("sha256").update(value).digest("hex");
export const expectedCsrf = (token: string): string =>
  createHmac("sha256", csrfSecret).update(`csrf-v1:${token}`).digest("base64url");

// A fresh app has fresh rate limiters, so tests cannot affect each other.
export function makeApp(options: { now?: () => Date; env?: Partial<Env>; db?: Db } = {}): Express {
  return createApp({ env: { ...testEnv(), ...options.env }, db: options.db ?? db, now: options.now });
}

async function removeTestUsers(): Promise<void> {
  // Owner role: the app role cannot delete users. Sessions go with them (cascade).
  await (await owner()).query(`DELETE FROM users WHERE email LIKE '%@${TEST_DOMAIN}'`);
}

// Call once at the top of a test file.
export function useAuthTestLifecycle(): void {
  beforeAll(removeTestUsers);
  afterAll(async () => {
    await removeTestUsers();
    await db.$disconnect();
    await ownerClient?.end();
  });
}

let sharedHash: Promise<string> | undefined;

export type TestUser = { id: string; email: string; password: string; displayName: string };

// Creates a user directly in the database (fast; avoids the registration rate limit).
export async function seedUser(overrides: { status?: "ACTIVE" | "DISABLED"; email?: string } = {}): Promise<TestUser> {
  const passwordHash = await (sharedHash ??= passwordHasher.hash(PASSWORD));
  const email = overrides.email ?? `${randomUUID()}@${TEST_DOMAIN}`;
  const user = await db.user.create({
    data: { email, displayName: "Test User", passwordHash, status: overrides.status ?? "ACTIVE" },
  });
  return { id: user.id, email, password: PASSWORD, displayName: "Test User" };
}

export const post = (app: Express, path: string) => request(app).post(path).set("Origin", ORIGIN);

export const loginRequest = (app: Express, email: string, password = PASSWORD) =>
  post(app, "/api/auth/login").send({ email, password });

export type Session = { token: string; cookie: string; csrf: string; user: TestUser };

export function setCookieHeaders(res: request.Response): string[] {
  return (res.headers["set-cookie"] as unknown as string[] | undefined) ?? [];
}

export function sessionFrom(res: request.Response, user: TestUser): Session {
  const raw = setCookieHeaders(res).find((header) => header.startsWith(`${COOKIE_NAME}=`));
  if (!raw) throw new Error(`no session cookie in response (status ${res.status})`);
  const token = raw.split(";")[0]!.slice(COOKIE_NAME.length + 1);
  return { token, cookie: `${COOKIE_NAME}=${token}`, csrf: res.body.csrfToken, user };
}

export async function signIn(app: Express, user?: TestUser): Promise<Session> {
  const account = user ?? (await seedUser());
  const res = await loginRequest(app, account.email, account.password);
  if (res.status !== 200) throw new Error(`login failed with ${res.status}`);
  return sessionFrom(res, account);
}

// Requests made as a signed-in browser would: cookie always, Origin and CSRF header for POST.
export const asUser = (app: Express, session: Session) => ({
  get: (path: string) => request(app).get(path).set("Cookie", session.cookie),
  post: (path: string) =>
    request(app).post(path).set("Cookie", session.cookie).set("Origin", ORIGIN).set("X-CSRF-Token", session.csrf),
});

export async function sessionRows(userId: string): Promise<Record<string, any>[]> {
  const result = await (await owner()).query('SELECT * FROM sessions WHERE "userId" = $1', [userId]);
  return result.rows;
}

// Moves a session's timestamps, to test expiry without waiting hours.
export async function ageSession(
  token: string,
  changes: { lastSeenAt?: Date; createdAt?: Date; expiresAt?: Date },
): Promise<void> {
  const sets: string[] = [];
  const values: unknown[] = [sha256(token)];
  for (const [column, value] of Object.entries(changes)) {
    values.push(value);
    sets.push(`"${column}" = $${values.length}`);
  }
  await (await owner()).query(`UPDATE sessions SET ${sets.join(", ")} WHERE "tokenHash" = $1`, values);
}

export const minutesAgo = (minutes: number, extraSeconds = 0): Date =>
  new Date(Date.now() - minutes * 60_000 - extraSeconds * 1000);
