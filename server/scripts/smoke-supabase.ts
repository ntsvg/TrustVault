// Usage: npm run smoke:supabase -w server      (needs STORAGE_DRIVER=supabase and the SUPABASE_* values in .env)
// A one-minute check, against YOUR real Supabase project, of the behaviours the automated tests can only
// check with a stub: private buckets, write-once uploads, read back, delete. Leaves nothing behind.
import { randomBytes } from "node:crypto";
import { SupabaseAnchorStore } from "../src/audit/anchors.js";
import { parseEnv } from "../src/config/env.js";
import { loadEnvFile } from "../src/config/loadEnvFile.js";
import { ObjectNotFoundError, SupabaseObjectStore } from "../src/storage/objectStore.js";

loadEnvFile();
const env = parseEnv(process.env);
if (env.STORAGE_DRIVER !== "supabase") throw new Error("Set STORAGE_DRIVER=supabase first");

let failures = 0;
const check = async (name: string, run: () => Promise<void>) => {
  try {
    await run();
    console.log(`PASS  ${name}`);
  } catch (error) {
    failures += 1;
    console.log(`FAIL  ${name}: ${(error as Error).message}`);
  }
};

const store = new SupabaseObjectStore(env.SUPABASE_URL!, env.SUPABASE_SECRET_KEY!, env.SUPABASE_BUCKET!);
const key = `smoke/${randomBytes(12).toString("hex")}`;
const body = randomBytes(64);

await check("documents bucket is private", () => store.assertPrivate());
await check("upload, read back identical bytes", async () => {
  await store.put(key, body);
  if (!(await store.get(key)).equals(body)) throw new Error("bytes differ");
});
await check("second upload to the same key is refused (no overwrite)", async () => {
  try {
    await store.put(key, randomBytes(8));
  } catch {
    return;
  }
  throw new Error("overwrite was allowed");
});
await check("delete, then reading fails", async () => {
  await store.delete(key);
  try {
    await store.get(key);
  } catch (error) {
    if (error instanceof ObjectNotFoundError) return;
    throw error;
  }
  throw new Error("object still readable");
});

if (env.SUPABASE_ANCHOR_BUCKET) {
  const anchors = new SupabaseAnchorStore(env.SUPABASE_URL!, env.SUPABASE_SECRET_KEY!, env.SUPABASE_ANCHOR_BUCKET);
  await check("anchor bucket is private", () => anchors.assertPrivate());
  await check("anchor listing works", async () => void (await anchors.list()));
}

console.log(failures === 0 ? "ALL CHECKS PASSED" : `${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
