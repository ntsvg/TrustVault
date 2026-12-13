import type { Db } from "./prisma.js";

// Refuses to run with a database role that could rewrite the audit log, for
// example if the owner URL is pasted into DATABASE_URL by mistake.
export async function assertRuntimeRole(db: Db): Promise<void> {
  const rows = await db.$queryRaw<{ unsafe: boolean }[]>`
    SELECT (
         r.rolsuper
      OR pg_has_role(current_user, c.relowner, 'MEMBER')
      OR has_table_privilege(current_user, c.oid, 'UPDATE, DELETE, TRUNCATE')
      OR has_any_column_privilege(current_user, c.oid, 'UPDATE')
    ) AS unsafe
    FROM pg_class c
    JOIN pg_roles r ON r.rolname = current_user
    WHERE c.oid = 'public.audit_entry'::regclass`;

  if (rows[0]?.unsafe !== false) {
    throw new Error("DATABASE_URL uses a role that can alter the audit log. Use the restricted trustvault_app role.");
  }
}
