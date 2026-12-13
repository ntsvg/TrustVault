// The operator CLI logic (owner role). Real PostgreSQL.
import { describe, expect, it } from "vitest";
import { createAuditServices } from "../src/audit/services.js";
import { manageUser } from "../src/cli/manageUser.js";
import { createPrisma } from "../src/db/prisma.js";
import { as, db, owner, seedUser, signIn, useDocTestLifecycle, makeWorld } from "./docHelpers.js";
import { ownerUrl, testEnv } from "./helpers.js";

useDocTestLifecycle();

describe("manageUser (owner role)", () => {
  it("promotes, demotes, disables (ending all sessions) and enables, one audit entry each", async () => {
    const ownerDb = createPrisma(ownerUrl);
    try {
      const { audit } = createAuditServices({ env: testEnv(), db: ownerDb, now: () => new Date() });
      const w = makeWorld();
      const user = await seedUser();
      const session = await signIn(w.app, user);
      const count = () => db.auditEntry.count();

      let before = await count();
      expect((await manageUser(ownerDb, audit, "promote", user.email.toUpperCase())).outcome).toBe("SUCCESS");
      expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).role).toBe("ADMIN");
      expect(await count()).toBe(before + 1);
      expect((await as(w.app, session).get("/api/admin/audit")).status).toBe(200);

      before = await count();
      expect((await manageUser(ownerDb, audit, "promote", user.email)).outcome).toBe("NOOP");
      expect(await count()).toBe(before + 1);

      expect((await manageUser(ownerDb, audit, "demote", user.email)).outcome).toBe("SUCCESS");
      expect((await as(w.app, session).get("/api/admin/audit")).status).toBe(403);

      expect((await manageUser(ownerDb, audit, "disable", user.email)).outcome).toBe("SUCCESS");
      expect((await as(w.app, session).get("/api/auth/me")).status).toBe(401); // sessions removed
      expect((await manageUser(ownerDb, audit, "enable", user.email)).outcome).toBe("SUCCESS");

      const last = await db.auditEntry.findFirstOrThrow({ where: { targetUserId: user.id }, orderBy: { seq: "desc" } });
      expect(last).toMatchObject({ action: "USER_STATUS_CHANGED", outcome: "SUCCESS", actorId: null });

      expect(await manageUser(ownerDb, audit, "promote", "nobody@auth-test.local")).toMatchObject({ outcome: "FAILED" });
    } finally {
      await ownerDb.$disconnect();
    }
  });

  it("the runtime role cannot change a role at all (so no web request can promote anyone)", async () => {
    const user = await seedUser();
    await expect(db.user.update({ where: { id: user.id }, data: { role: "ADMIN" } })).rejects.toThrow();
    void owner;
  });
});
