// Usage: npm run user:manage -w server -- <promote|demote|disable|enable> <email>
// Connects as the OWNER role (MIGRATION_DATABASE_URL). Run it from a trusted machine.
import { createAuditServices } from "../src/audit/services.js";
import { manageUser, type UserCommand } from "../src/cli/manageUser.js";
import { parseEnv } from "../src/config/env.js";
import { loadEnvFile } from "../src/config/loadEnvFile.js";
import { createPrisma } from "../src/db/prisma.js";

const [command, email] = process.argv.slice(2);
if (!["promote", "demote", "disable", "enable"].includes(command ?? "") || !email) {
  console.error("Usage: manage-user <promote|demote|disable|enable> <email>");
  process.exit(2);
}

loadEnvFile();
const env = parseEnv(process.env);
const ownerUrl = process.env.MIGRATION_DATABASE_URL;
if (!ownerUrl) throw new Error("MIGRATION_DATABASE_URL (the owner role) is required");

const db = createPrisma(ownerUrl);
try {
  const { audit } = createAuditServices({ env, db, now: () => new Date() });
  const result = await manageUser(db, audit, command as UserCommand, email);
  console.log(`${result.outcome}: ${result.message}`);
  process.exitCode = result.outcome === "FAILED" ? 1 : 0;
} finally {
  await db.$disconnect();
}
