import pg from "pg";
import { parseEnv, type Env } from "../src/config/env.js";
import { loadEnvFile } from "../src/config/loadEnvFile.js";

loadEnvFile();

function testUrl(name: "TEST_DATABASE_URL" | "TEST_MIGRATION_DATABASE_URL"): string {
  const url = process.env[name];
  if (!url || !new URL(url).pathname.endsWith("_test")) {
    throw new Error(`${name} must be set and name a database ending in _test`);
  }
  return url;
}

export const appUrl = testUrl("TEST_DATABASE_URL");
export const ownerUrl = testUrl("TEST_MIGRATION_DATABASE_URL");

export const validEnv: Record<string, string> = {
  NODE_ENV: "test",
  APP_ORIGIN: "http://localhost:5173",
  DATABASE_URL: appUrl,
  CSRF_SECRET: Buffer.alloc(32, 1).toString("base64"),
  AUDIT_HMAC_KEY: Buffer.alloc(32, 2).toString("base64"),
  AUDIT_KEY_ID: "test",
  STORAGE_DRIVER: "memory",
};

export const testEnv = (): Env => parseEnv(validEnv);

export async function connect(url: string): Promise<pg.Client> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  return client;
}
