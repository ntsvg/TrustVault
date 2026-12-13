import { createApp } from "./app.js";
import { SESSION_PURGE_INTERVAL_MS } from "./auth/config.js";
import { getDummyPasswordHash } from "./auth/passwords.js";
import { createSessionService } from "./auth/sessionService.js";
import { anchorDriver, parseEnv } from "./config/env.js";
import { loadEnvFile } from "./config/loadEnvFile.js";
import { assertRuntimeRole } from "./db/assertRuntimeRole.js";
import { assertUtcSession } from "./db/assertUtc.js";
import { createPrisma } from "./db/prisma.js";
import { createAuditServices } from "./audit/services.js";
import { SupabaseAnchorStore } from "./audit/anchors.js";
import { purgePending } from "./modules/documents/purge.js";
import { createObjectStore } from "./storage/objectStore.js";

loadEnvFile();
const env = parseEnv(process.env);
const db = createPrisma(env.DATABASE_URL);
await assertRuntimeRole(db);
await assertUtcSession(db);

// Private storage only: refuse to start if a bucket could be publicly readable.
const store = createObjectStore(env);
await store.assertPrivate();
const auditServices = createAuditServices({ env, db, now: () => new Date() });
if (auditServices.anchorStore instanceof SupabaseAnchorStore) await auditServices.anchorStore.assertPrivate();
await getDummyPasswordHash(); // prepare it now so the first unknown-email login is not slower

// Housekeeping only: expired sessions are already rejected on every request.
const sessions = createSessionService(db, () => new Date());
setInterval(() => {
  sessions.purgeExpired().catch((error) => console.error("Session purge failed", error));
}, SESSION_PURGE_INTERVAL_MS).unref();

// Retry storage purges of deleted documents, drop expired view sessions, and anchor the audit chain.
const every = (ms: number, label: string, job: () => Promise<unknown>) =>
  setInterval(() => job().catch((error) => console.error(`${label} failed`, error)), ms).unref();
every(5 * 60_000, "Document purge", () => purgePending(db, store, () => new Date()));
every(10 * 60_000, "View session purge", () => db.viewSession.deleteMany({ where: { expiresAt: { lte: new Date() } } }));
// Memory anchors vanish on restart, so the scheduler only anchors to a durable store.
if (anchorDriver(env) !== "memory") every(10 * 60_000, "Audit anchoring", () => auditServices.anchors.anchorIfNeeded());
else console.warn("Anchor driver is memory: audit anchoring is OFF (development only).");
void purgePending(db, store, () => new Date()).catch((error) => console.error("Document purge failed", error));

const server = createApp({ env, db, store, auditServices }).listen(env.PORT, (error) => {
  if (error) throw error;
  console.log(`TrustVault API listening on port ${env.PORT}`);
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    server.close(() => void db.$disconnect().then(() => process.exit(0)));
  });
}
