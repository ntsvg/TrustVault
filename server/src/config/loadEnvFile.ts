import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Reads the repository-root .env for local development. Real environment
// variables take priority, and hosted deployments normally have no file.
export function loadEnvFile(): void {
  // src/config and dist/config are both three levels below the repository root.
  const path = fileURLToPath(new URL("../../../.env", import.meta.url));
  if (existsSync(path)) process.loadEnvFile(path);
}
