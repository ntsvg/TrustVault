// Creates .env from .env.example with fresh random secrets. Never overwrites.
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const root = new URL("../", import.meta.url);
const password = () => randomBytes(24).toString("hex"); // hex is safe inside a URL

const ownerPassword = password();
const appPassword = password();

const env = readFileSync(new URL(".env.example", root), "utf8")
  .replaceAll("__GENERATE_OWNER__", ownerPassword)
  .replaceAll("__GENERATE_APP__", appPassword)
  .replace(/__GENERATE_KEY__/g, () => randomBytes(32).toString("base64"))
  .replace("POSTGRES_SUPERUSER_PASSWORD=__GENERATE__", `POSTGRES_SUPERUSER_PASSWORD=${password()}`);

try {
  // "wx" fails if the file exists; 0o600 makes it readable by you only.
  writeFileSync(new URL(".env", root), env, { flag: "wx", mode: 0o600 });
  console.log("Created .env");
} catch (error) {
  if (error.code !== "EEXIST") throw error;
  console.error(".env already exists; delete it first if you want new secrets.");
  process.exit(1);
}
