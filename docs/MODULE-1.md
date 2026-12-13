# Module 1: decisions and how to explain them

## Two database roles
`trustvault_owner` owns the tables and runs migrations. `trustvault_app` is what
Express uses and can do only what the migration grants.

*Interview answer:* "If my server has a bug or SQL injection, the database still
refuses to edit audit history, delete documents or promote a user."

The server checks this at startup (`db/assertRuntimeRole.ts`) and will not run with
a role that could alter the audit log.

## Rules in the database
| Rule | How | File |
| --- | --- | --- |
| Audit rows cannot change | No grant, plus triggers that also stop the owner | security_hardening |
| Each audit row continues the chain | `AFTER INSERT` trigger checks `seq` and `prevHash` | security_hardening |
| App cannot rewind the chain head | Only a `SECURITY DEFINER` trigger writes it | security_hardening |
| App cannot create or promote admins | No `UPDATE(role)`, plus an insert trigger | security_hardening |
| Owner, storage key, checksum are fixed | Column-level `UPDATE` grants | security_hardening |
| Nobody grants themselves access | `CHECK (userId <> grantedById)` | security_hardening |

**Why `UPDATE(id)` on `audit_head`?** PostgreSQL requires some update right to run
`SELECT ... FOR UPDATE`. `id` is pinned to 1 by a check, so this allows locking and
nothing else.

**Why `SECURITY DEFINER`, and is it safe?** The trigger needs a right the app lacks.
It takes no user-supplied SQL, pins `search_path`, and names the table in full.

**Why not column-level INSERT on `users`?** It was tried first. A test showed that
Prisma always sends `role` and `status`, so inserts failed. A trigger replaced it.

## Environment validation
One schema (`config/env.ts`), checked once at boot. It rejects short or reused
secrets, publishable Supabase keys, and in production plain HTTP or in-memory
storage. Error messages name the variable and never print its value.

## Other choices
- **`createApp` is separate from `listen`,** so Supertest drives the real app.
- **One root `.env`,** read by Compose, Prisma and the server. No dotenv package.
- **Database bound to 127.0.0.1,** so it is not exposed to your network.
- **`documentId` has no index of its own on `permissions`:** the unique
  `(documentId, userId)` index already covers it.
- **Soft delete for documents:** the app role has no `DELETE`, so history stays.
- **Tables are mapped to snake_case names** for the hand-written locking SQL.

## Changes from the approved design
- Enum values are on separate lines. The one-line form in the design was invalid Prisma.
- Added the chain trigger, column-level grants, the no-self-grant check,
  `ViewSession.createdAt` and its indexes, and the startup role check.
- The Supabase revoke also covers `service_role`, so the storage key cannot be used
  to edit tables through the Data API.
