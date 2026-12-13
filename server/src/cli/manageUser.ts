// Operator actions on accounts. Run with the OWNER database role (scripts/manage-user.ts):
// the runtime role cannot change "role" at all, so no web request can ever promote anyone.
// Every call writes one audit entry in the same transaction.
import type { AuditService } from "../audit/log.js";
import type { Db } from "../db/prisma.js";

export type UserCommand = "promote" | "demote" | "disable" | "enable";
export type UserCommandResult = { outcome: "SUCCESS" | "NOOP" | "FAILED"; message: string };

export async function manageUser(db: Db, audit: AuditService, command: UserCommand, rawEmail: string): Promise<UserCommandResult> {
  const email = rawEmail.trim().toLowerCase();
  return db.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<{ id: string; role: "USER" | "ADMIN"; status: "ACTIVE" | "DISABLED" }[]>`
      SELECT "id", "role", "status" FROM "users" WHERE "email" = ${email} FOR UPDATE`;
    const user = rows[0];
    const isRole = command === "promote" || command === "demote";
    const action = isRole ? ("ADMIN_ROLE_GRANTED" as const) : ("USER_STATUS_CHANGED" as const);
    const base = { actorId: null, action, targetUserId: user?.id ?? null, ip: null };

    if (!user) {
      await audit.append(tx, { ...base, outcome: "FAILED", metadata: { via: "cli", command, reason: "unknown_user" } });
      return { outcome: "FAILED" as const, message: "No user with that email" };
    }

    const wantRole = command === "promote" ? "ADMIN" : "USER";
    const wantStatus = command === "disable" ? "DISABLED" : "ACTIVE";
    const unchanged = isRole ? user.role === wantRole : user.status === wantStatus;
    if (unchanged) {
      await audit.append(tx, { ...base, outcome: "NOOP", metadata: { via: "cli", command } });
      return { outcome: "NOOP" as const, message: `Nothing to do: ${email} is already ${isRole ? wantRole : wantStatus}` };
    }

    if (isRole) await tx.user.update({ where: { id: user.id }, data: { role: wantRole } });
    else {
      await tx.user.update({ where: { id: user.id }, data: { status: wantStatus } });
      if (wantStatus === "DISABLED") await tx.session.deleteMany({ where: { userId: user.id } }); // sign them out everywhere now
    }
    await audit.append(tx, { ...base, outcome: "SUCCESS", metadata: { via: "cli", command } });
    return { outcome: "SUCCESS" as const, message: `${command} ${email}: done` };
  });
}
