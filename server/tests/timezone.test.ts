import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, describe, expect, it } from "vitest";
import { assertUtcSession } from "../src/db/assertUtc.js";
import { createPrisma } from "../src/db/prisma.js";
import { PrismaClient } from "../src/generated/prisma/client.js";
import { appUrl } from "./helpers.js";

const clients: PrismaClient[] = [];
afterAll(() => Promise.all(clients.map((c) => c.$disconnect())));

describe("database time zone", () => {
  it("is UTC for the application's connections, set by the migrations", async () => {
    const db = createPrisma(appUrl);
    clients.push(db);
    await expect(assertUtcSession(db)).resolves.toBeUndefined();
  });

  it("round-trips a timestamp exactly", async () => {
    const db = createPrisma(appUrl);
    clients.push(db);
    const written = new Date("2026-03-04T05:06:07.089Z");
    const [row] = await db.$queryRaw<{ value: Date }[]>`SELECT ${written}::timestamptz AS value`;
    expect(row!.value.toISOString()).toBe(written.toISOString());
  });

  it("makes the server refuse a connection that is not in UTC", async () => {
    const other = new PrismaClient({
      adapter: new PrismaPg({ connectionString: appUrl, options: "-c TimeZone=Asia/Calcutta" }),
    });
    clients.push(other);
    await expect(assertUtcSession(other)).rejects.toThrow(/expected UTC/);
  });
});
