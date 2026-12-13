// Usage: npm run audit:verify -w server
// Read-only. Recomputes every HMAC, checks every link and the head, then checks the external anchors.
// Exit code 0 = intact, 1 = tampering or inconsistency found, 2 = could not run.
import { createAuditServices } from "../src/audit/services.js";
import { parseEnv } from "../src/config/env.js";
import { loadEnvFile } from "../src/config/loadEnvFile.js";
import { createPrisma } from "../src/db/prisma.js";

loadEnvFile();
const env = parseEnv(process.env);
const db = createPrisma(env.DATABASE_URL);
try {
  const report = await createAuditServices({ env, db, now: () => new Date() }).check();
  console.log(JSON.stringify(report, null, 2));
  console.log(report.ok ? "AUDIT LOG OK" : "AUDIT LOG PROBLEM FOUND");
  process.exitCode = report.ok ? 0 : 1;
} catch (error) {
  console.error("Could not verify:", error);
  process.exitCode = 2;
} finally {
  await db.$disconnect();
}
