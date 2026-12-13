import type { Prisma } from "../generated/prisma/client.js";
import type { Db } from "../db/prisma.js";
import { ABSOLUTE_TIMEOUT_MS, IDLE_TIMEOUT_MS, TOUCH_INTERVAL_MS } from "./config.js";
import { generateSessionToken, hashSessionToken } from "./tokens.js";
import type { AuthContext } from "./types.js";

export type SessionService = ReturnType<typeof createSessionService>;

export function createSessionService(db: Db, now: () => Date) {
  return {
    // Takes a transaction client so a caller can create the session in the same
    // transaction as other writes (the audit entry is appended there).
    async create(tx: Prisma.TransactionClient, userId: string): Promise<{ token: string; expiresAt: Date }> {
      const token = generateSessionToken();
      const createdAt = now();
      const expiresAt = new Date(createdAt.getTime() + ABSOLUTE_TIMEOUT_MS);
      await tx.session.create({
        data: { tokenHash: hashSessionToken(token), userId, createdAt, lastSeenAt: createdAt, expiresAt },
      });
      return { token, expiresAt };
    },

    // Returns the user behind a token, or null. The only way identity enters a request.
    async authenticate(token: string): Promise<AuthContext | null> {
      const tokenHash = hashSessionToken(token);
      const session = await db.session.findUnique({
        where: { tokenHash },
        select: {
          id: true,
          lastSeenAt: true,
          expiresAt: true,
          user: { select: { id: true, email: true, displayName: true, role: true, status: true } },
        },
      });
      if (!session) return null;

      const current = now().getTime();
      const idleExpired = current - session.lastSeenAt.getTime() >= IDLE_TIMEOUT_MS;
      const absoluteExpired = current >= session.expiresAt.getTime();

      if (idleExpired || absoluteExpired || session.user.status !== "ACTIVE") {
        await db.session.deleteMany({ where: { id: session.id } });
        return null;
      }

      // Conditional update: only the first request in each interval writes.
      if (current - session.lastSeenAt.getTime() >= TOUCH_INTERVAL_MS) {
        await db.session.updateMany({
          where: { id: session.id, lastSeenAt: session.lastSeenAt },
          data: { lastSeenAt: new Date(current) },
        });
      }

      const { id, email, displayName, role } = session.user;
      return { sessionId: session.id, sessionToken: token, user: { id, email, displayName, role } };
    },

    // Both take an optional transaction client so the audit entry commits with the revocation.
    // They return how many sessions were removed (0 means it was already gone).
    async revoke(token: string, client: Prisma.TransactionClient = db): Promise<number> {
      return (await client.session.deleteMany({ where: { tokenHash: hashSessionToken(token) } })).count;
    },

    async revokeAllForUser(userId: string, client: Prisma.TransactionClient = db): Promise<number> {
      return (await client.session.deleteMany({ where: { userId } })).count;
    },

    // Housekeeping: expired rows are already useless, this just keeps the table small.
    async purgeExpired(): Promise<number> {
      const current = now();
      const result = await db.session.deleteMany({
        where: {
          OR: [{ expiresAt: { lte: current } }, { lastSeenAt: { lte: new Date(current.getTime() - IDLE_TIMEOUT_MS) } }],
        },
      });
      return result.count;
    },
  };
}
