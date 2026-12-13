import type { Db } from "./prisma.js";

// Prisma's pg adapter drops the offset when reading timestamptz, so it is only
// correct in a UTC session. Session expiry depends on that, so fail closed.
export async function assertUtcSession(db: Db): Promise<void> {
  const rows = await db.$queryRaw<{ zone: string }[]>`SELECT current_setting('TimeZone') AS zone`;
  const zone = rows[0]?.zone;
  if (zone !== "UTC" && zone !== "Etc/UTC") {
    throw new Error(
      `Database connection time zone is "${zone}", expected UTC. ` +
        `Run the migrations (they set it), or: ALTER DATABASE <name> SET timezone TO 'UTC';`,
    );
  }
}
