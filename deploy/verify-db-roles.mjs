// Reproducible check of the database role restrictions on a freshly migrated database.
// Usage: node deploy/verify-db-roles.mjs <owner-url> <app-url>   (both pointing at the same freshly migrated database)
import { createRequire } from "node:module";
const require = createRequire(new URL("../server/package.json", import.meta.url));
const pg = require("pg");
const run = async (url, sql) => { const c = new pg.Client({ connectionString: url }); await c.connect(); try { return (await c.query(sql)).rows; } catch (e) { return "ERROR: " + e.message; } finally { await c.end(); } };
const [owner, app] = process.argv.slice(2);
console.log("tables:", (await run(owner, "SELECT count(*) FROM information_schema.tables WHERE table_schema='public'"))[0].count);
for (const sql of ["DROP TABLE users", "ALTER TABLE users ADD COLUMN x int", "UPDATE audit_entry SET ip='x'", "DELETE FROM audit_entry", "TRUNCATE audit_entry", "DELETE FROM users", "CREATE TABLE evil(x int)"]) console.log("app role:", sql.padEnd(40), String(await run(app, sql)).slice(0, 70));
console.log("app role can SELECT users:", Array.isArray(await run(app, "SELECT count(*) FROM users")));
