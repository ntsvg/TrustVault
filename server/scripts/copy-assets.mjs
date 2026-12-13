// tsc only emits compiled TypeScript. The PDF worker is plain .mjs and must sit next to the compiled renderer.
import { cpSync } from "node:fs";
import { fileURLToPath } from "node:url";

const from = fileURLToPath(new URL("../src/render/pdfWorker.mjs", import.meta.url));
const to = fileURLToPath(new URL("../dist/render/pdfWorker.mjs", import.meta.url));
cpSync(from, to);
console.log("copied pdfWorker.mjs to dist/render");
