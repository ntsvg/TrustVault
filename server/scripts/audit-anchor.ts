// Usage: npm run audit:anchor -w server
// Writes a signed anchor of the current audit head to the external anchor store.
// Run it on a schedule (the server also does it every 10 minutes when there is something new).
import { createAuditServices } from "../src/audit/services.js";
import { anchorDriver, parseEnv } from "../src/config/env.js";
import { loadEnvFile } from "../src/config/loadEnvFile.js";
import { createPrisma } from "../src/db/prisma.js";

loadEnvFile();
const env = parseEnv(process.env);
if (anchorDriver(env) === "memory") {
  console.error("Refusing: memory anchors vanish when this script exits, which would leave the chain pointing at an anchor that no longer exists.\nSet ANCHOR_DRIVER=file (with ANCHOR_DIR) or supabase.");
  process.exit(2);
}
const db = createPrisma(env.DATABASE_URL);
try {
  const result = await createAuditServices({ env, db, now: () => new Date() }).anchors.create(null);
  console.log(JSON.stringify(result, null, 2));
} finally {
  await db.$disconnect();
}
