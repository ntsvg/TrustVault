// Applies migrations to the test database, and refuses to touch anything else.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const envFile = fileURLToPath(new URL("../../.env", import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

const url = process.env.TEST_MIGRATION_DATABASE_URL;
if (!url || !new URL(url).pathname.endsWith("_test")) {
  console.error("TEST_MIGRATION_DATABASE_URL must be set and name a database ending in _test");
  process.exit(1);
}

const result = spawnSync("npx", ["prisma", "migrate", "deploy"], {
  cwd: fileURLToPath(new URL("..", import.meta.url)),
  env: { ...process.env, MIGRATION_DATABASE_URL: url },
  stdio: "inherit",
  shell: process.platform === "win32",
});
process.exit(result.status ?? 1);
