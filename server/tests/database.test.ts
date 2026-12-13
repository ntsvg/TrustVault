// Proves the database-level rules against real PostgreSQL, using the same
// restricted role as the server.
import { randomBytes, randomUUID } from "node:crypto";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPrisma } from "../src/db/prisma.js";
import { appUrl, connect, ownerUrl } from "./helpers.js";

const db = createPrisma(appUrl);
let app: pg.Client;
let owner: pg.Client;
let userId: string;
let otherId: string;
let documentId: string;

const hex = () => randomBytes(32).toString("hex");
// Shape of a real Argon2id hash; the users table now rejects anything else.
const HASH = "$argon2id$v=19$m=19456,t=2,p=1$c29tZXNhbHRzb21lc2FsdA$aGFzaGhhc2hoYXNoaGFzaGhhc2hoYXNoaGFzaGhhc2g";
const DENIED = { code: "42501" }; // insufficient_privilege
const CHECK = { code: "23514" }; // check_violation

// Runs inside a transaction that is always rolled back, leaving no trace.
async function rolledBack(client: pg.Client, work: () => Promise<void>) {
  await client.query("BEGIN");
  try {
    await work();
  } finally {
    await client.query("ROLLBACK");
  }
}

async function appendEntry(client: pg.Client, change: { seqOffset?: number; prevHash?: string } = {}) {
  const head = (await client.query('SELECT "seq", "hash" FROM audit_head WHERE id = 1 FOR UPDATE')).rows[0];
  const seq = BigInt(head.seq) + 1n + BigInt(change.seqOffset ?? 0);
  const hash = hex();
  await client.query(
    `INSERT INTO audit_entry ("seq","occurredAt","action","outcome","metadata","keyId","prevHash","hash")
     VALUES ($1, now(), 'LOGIN', 'SUCCESS', '{}', 'test', $2, $3)`,
    [seq.toString(), change.prevHash ?? head.hash, hash],
  );
  return { seq: seq.toString(), hash };
}

beforeAll(async () => {
  app = await connect(appUrl);
  owner = await connect(ownerUrl);

  // Created through Prisma, which also proves the grants fit the queries it sends.
  const makeUser = () =>
    db.user.create({ data: { email: `${randomUUID()}@test.local`, displayName: "T", passwordHash: HASH } });
  userId = (await makeUser()).id;
  otherId = (await makeUser()).id;
  documentId = (
    await db.document.create({
      data: {
        ownerId: userId, originalName: "a.pdf", mimeType: "application/pdf",
        sizeBytes: 10, pageCount: 1, sha256: hex(), storageKey: randomUUID(),
      },
    })
  ).id;
});

afterAll(async () => {
  await owner.query("DELETE FROM documents WHERE id = $1", [documentId]);
  await owner.query("DELETE FROM users WHERE id = ANY($1::uuid[])", [[userId, otherId]]);
  await Promise.all([db.$disconnect(), app.end(), owner.end()]);
});

describe("audit log is append-only", () => {
  it.each(['UPDATE audit_entry SET "ip" = $$x$$', "DELETE FROM audit_entry", "TRUNCATE audit_entry"])(
    "runtime role cannot run: %s",
    async (sql) => {
      await expect(app.query(sql)).rejects.toMatchObject(DENIED);
    },
  );

  it("triggers also stop the table owner", async () => {
    await rolledBack(owner, async () => {
      await appendEntry(owner);
      await expect(owner.query('UPDATE audit_entry SET "ip" = $$x$$')).rejects.toThrow(/append-only/);
    });
    await expect(owner.query("TRUNCATE audit_entry")).rejects.toThrow(/append-only/);
  });

  it("a correct entry advances the head", async () => {
    await rolledBack(app, async () => {
      const entry = await appendEntry(app);
      const head = (await app.query('SELECT "seq", "hash" FROM audit_head')).rows[0];
      expect(head).toEqual(entry);
    });
  });

  it.each([
    ["skips a number", { seqOffset: 1 }],
    ["links to the wrong hash", { prevHash: "f".repeat(64) }],
  ])("rejects an entry that %s", async (_name, change) => {
    await rolledBack(app, async () => {
      await expect(appendEntry(app, change)).rejects.toThrow(/does not continue the chain/);
    });
  });

  it("runtime role cannot rewind, replace or remove the head", async () => {
    await expect(app.query('UPDATE audit_head SET "seq" = 0')).rejects.toMatchObject(DENIED);
    await expect(app.query('UPDATE audit_head SET "hash" = $1', [hex()])).rejects.toMatchObject(DENIED);
    await expect(app.query("DELETE FROM audit_head")).rejects.toMatchObject(DENIED);
  });
});

describe("least privilege", () => {
  it("cannot create or promote an admin", async () => {
    await expect(app.query("UPDATE users SET role = 'ADMIN' WHERE id = $1", [userId])).rejects.toMatchObject(DENIED);
    await expect(
      db.user.create({
        data: { email: `${randomUUID()}@test.local`, displayName: "T", passwordHash: HASH, role: "ADMIN" },
      }),
    ).rejects.toThrow(/must have role USER/);
    expect(await db.user.count({ where: { id: { in: [userId, otherId] }, role: "USER" } })).toBe(2);
  });

  it.each(['"ownerId" = "ownerId"', '"storageKey" = $$x$$', '"sha256" = "sha256"'])(
    "cannot change a document's %s",
    async (assignment) => {
      await expect(app.query(`UPDATE documents SET ${assignment}`)).rejects.toMatchObject(DENIED);
    },
  );

  it.each(["users", "documents", "permissions", "document_admins"])("cannot delete from %s", async (table) => {
    await expect(app.query(`DELETE FROM ${table}`)).rejects.toMatchObject(DENIED);
  });

  it("cannot change the schema or read migration history", async () => {
    await expect(app.query("ALTER TABLE audit_entry DISABLE TRIGGER ALL")).rejects.toMatchObject(DENIED);
    await expect(app.query("CREATE TABLE public.sneaky (id int)")).rejects.toMatchObject(DENIED);
    await expect(app.query("SELECT * FROM _prisma_migrations")).rejects.toMatchObject(DENIED);
  });
});

describe("integrity constraints", () => {
  const grant = (to: string, by: string) =>
    app.query(
      `INSERT INTO permissions ("id","documentId","userId","level","grantedById")
       VALUES (gen_random_uuid(), $1, $2, 'VIEW', $3)`,
      [documentId, to, by],
    );

  it("rejects a self-grant and a second row for the same user", async () => {
    await rolledBack(app, async () => {
      await expect(grant(otherId, otherId)).rejects.toMatchObject(CHECK);
    });
    await rolledBack(app, async () => {
      await grant(otherId, userId);
      await expect(grant(otherId, userId)).rejects.toMatchObject({ code: "23505" });
    });
  });

  it("rejects an email that is not normalised", async () => {
    await expect(
      db.user.create({ data: { email: "Mixed@Test.local", displayName: "T", passwordHash: HASH } }),
    ).rejects.toThrow();
  });

  it("rejects a deleted status without a deletion time", async () => {
    await expect(app.query("UPDATE documents SET status = 'DELETED' WHERE id = $1", [documentId]))
      .rejects.toMatchObject(CHECK);
  });
});

describe("row locks used by revocation", () => {
  it("a reader's FOR SHARE lock makes a revoker's FOR UPDATE wait", async () => {
    const revoker = await connect(appUrl);
    const lock = "SELECT id FROM documents WHERE id = $1";
    try {
      await app.query("BEGIN");
      await app.query(`${lock} FOR SHARE`, [documentId]);

      await revoker.query("BEGIN");
      await revoker.query("SET LOCAL lock_timeout = '300ms'");
      await expect(revoker.query(`${lock} FOR UPDATE`, [documentId])).rejects.toMatchObject({ code: "55P03" });
    } finally {
      await revoker.query("ROLLBACK");
      await app.query("ROLLBACK");
      await revoker.end();
    }
  });
});
