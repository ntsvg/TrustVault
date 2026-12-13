// Validates a production env file against the SAME rules the API enforces at boot, without starting anything.
// Usage: node deploy/check-env.mjs .env.production   (needs `npm run build -w server` first). Prints names only, never values.
import { readFileSync } from "node:fs";
const file = process.argv[2] ?? ".env.production";
const raw = Object.fromEntries(
  readFileSync(file, "utf8").split("\n").filter((l) => l.trim() && !l.trim().startsWith("#") && l.includes("="))
    .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()]),
);
const problems = [];
for (const k of ["SITE_ADDRESS","POSTGRES_SUPERUSER_PASSWORD","OWNER_DB_PASSWORD","APP_DB_PASSWORD","CSRF_SECRET","AUDIT_HMAC_KEY","SUPABASE_URL","SUPABASE_SECRET_KEY","SUPABASE_BUCKET","SUPABASE_ANCHOR_BUCKET"]) {
  if (!raw[k]) problems.push(`${k}: missing`);
  else if (/CHANGE_ME/.test(raw[k]) || /example\.com|YOUR-PROJECT/.test(raw[k])) problems.push(`${k}: still a placeholder`);
}
if (raw.SITE_ADDRESS && /[:/]/.test(raw.SITE_ADDRESS)) problems.push("SITE_ADDRESS: host name only (no scheme, port or path)");
const pw = ["POSTGRES_SUPERUSER_PASSWORD","OWNER_DB_PASSWORD","APP_DB_PASSWORD"].map((k) => raw[k]).filter(Boolean);
if (new Set(pw).size !== pw.length) problems.push("database passwords must all differ");
// Same schema the server uses (compose maps these exact values into the api container).
const { parseEnv } = await import(new URL("../server/dist/config/env.js", import.meta.url));
try {
  parseEnv({
    NODE_ENV: "production", PORT: "3000", APP_ORIGIN: `https://${raw.SITE_ADDRESS}`, TRUST_PROXY: "1",
    DATABASE_URL: `postgresql://trustvault_app:x@db:5432/trustvault`,
    CSRF_SECRET: raw.CSRF_SECRET, AUDIT_HMAC_KEY: raw.AUDIT_HMAC_KEY, AUDIT_KEY_ID: raw.AUDIT_KEY_ID || "k1",
    STORAGE_DRIVER: "supabase", SUPABASE_URL: raw.SUPABASE_URL, SUPABASE_SECRET_KEY: raw.SUPABASE_SECRET_KEY,
    SUPABASE_BUCKET: raw.SUPABASE_BUCKET, ANCHOR_DRIVER: "supabase", SUPABASE_ANCHOR_BUCKET: raw.SUPABASE_ANCHOR_BUCKET,
  });
} catch (e) { problems.push(...String(e.message).split("\n").slice(1).map((s) => s.trim())); }
if (problems.length) { console.error(`${file}: ${problems.length} problem(s)\n - ` + problems.join("\n - ")); process.exit(1); }
console.log(`${file}: OK (format only. Cannot confirm the Supabase key works or DNS points here)`);
