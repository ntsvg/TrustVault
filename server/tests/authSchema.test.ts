// The database refuses what the application must never do (migration auth_hardening).
import { randomBytes } from "node:crypto";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appUrl, connect } from "./helpers.js";

const GOOD = "$argon2id$v=19$m=19456,t=2,p=1$c29tZXNhbHRzb21lc2FsdA$aGFzaGhhc2hoYXNoaGFzaGhhc2hoYXNoaGFzaGhhc2g";
const CHECK = { code: "23514" };

let app: pg.Client;
beforeAll(async () => {
  app = await connect(appUrl);
});
afterAll(() => app.end());

async function rolledBack(work: () => Promise<void>) {
  await app.query("BEGIN");
  try {
    await work();
  } finally {
    await app.query("ROLLBACK");
  }
}

const insertUser = (hash: string) =>
  app.query(
    `INSERT INTO users ("id","email","displayName","passwordHash") VALUES (gen_random_uuid(), $1, 'T', $2) RETURNING id`,
    [`${randomBytes(8).toString("hex")}@schema-test.local`, hash],
  );

describe("password hash column", () => {
  it("accepts an Argon2id hash", async () => {
    await rolledBack(async () => {
      await expect(insertUser(GOOD)).resolves.toBeDefined();
    });
  });

  it.each([
    ["a plaintext password", "correct horse battery staple"],
    ["a bcrypt hash", "$2b$12$abcdefghijklmnopqrstuuABCDEFGHIJKLMNOPQRSTUVWXYZ012345"],
    ["an Argon2i hash", GOOD.replace("argon2id", "argon2i")],
    ["an empty string", ""],
    ["an Argon2id hash with trailing text", `${GOOD} extra`],
  ])("rejects %s", async (_name, hash) => {
    await rolledBack(async () => {
      await expect(insertUser(hash)).rejects.toMatchObject(CHECK);
    });
  });
});

describe("session lifetime", () => {
  const insertSession = (userId: string, lifetime: string) =>
    app.query(
      `INSERT INTO sessions ("id","tokenHash","userId","createdAt","lastSeenAt","expiresAt")
       VALUES (gen_random_uuid(), $1, $2, now(), now(), now() + $3::interval)`,
      [randomBytes(32).toString("hex"), userId, lifetime],
    );

  it("allows exactly 8 hours and rejects anything longer", async () => {
    await rolledBack(async () => {
      const { id } = (await insertUser(GOOD)).rows[0];
      await expect(insertSession(id, "8 hours")).resolves.toBeDefined();
      await expect(insertSession(id, "8 hours 1 second")).rejects.toMatchObject(CHECK);
    });
  });

  it("rejects a session that expires before it starts", async () => {
    await rolledBack(async () => {
      const { id } = (await insertUser(GOOD)).rows[0];
      await expect(insertSession(id, "-1 minute")).rejects.toMatchObject(CHECK);
    });
  });

  it("the runtime role cannot extend a session's expiry", async () => {
    await expect(app.query('UPDATE sessions SET "expiresAt" = now() + interval \'100 days\'')).rejects.toMatchObject({ code: "42501" });
  });
});
