# Module 3: core backend and security

Documents, sharing, secure view and download, immediate revocation, and the tamper-evident audit
log. No frontend and no deployment. Start with the [status table](#status-by-requirement) if you only
want to know what is done, what is tested and what is not.

## Inputs this module was built from

- The approved architecture document and your clarifications (single Express boundary, per-document
  admin delegation, private storage only, external audit anchors, recheck on every page request).
- The delivered Module 2 project. **The ZIP you said you uploaded for this turn, and the "11-page
  architecture" file, were not present in my workspace** (the uploads folder was empty). I therefore
  started from the Module 2 ZIP I had already delivered (its 174 tests passed unchanged before I touched
  anything) and from the design decisions agreed earlier. If your uploaded version differs, tell me.

## Status by requirement

"Executed" means I ran it in this session, against a real PostgreSQL 16 server, and it passed.

| Requirement | Status |
| --- | --- |
| PDF / PNG / JPEG upload, 10 MB, 50 pages | Implemented, tested |
| Content validated from bytes (magic number, full decode, PDF load) | Implemented, tested |
| Server-generated storage keys, private storage only | Implemented, tested (in-memory store). **Supabase adapter tested only against a stub of the SDK** |
| SHA-256 calculated, client hash verified, read-back verified, verified again on every read | Implemented, tested |
| Listing, metadata, secure deletion with purge retry | Implemented, tested |
| Storage cleanup when the database transaction fails | Implemented, tested |
| VIEW / DOWNLOAD levels; create, update, revoke | Implemented, tested |
| Owner-only appointment of admins; per-document admin delegation | Implemented, tested |
| Admins have no automatic access | Implemented, tested |
| No self-grants | Implemented, tested (application and database CHECK) |
| 404 / 403 policy (no enumeration) | Implemented, tested |
| Watermarked server-rendered pages; original never returned by VIEW | Implemented, tested |
| Recheck at view-session creation and on every page request | Implemented, tested |
| DOWNLOAD needs DOWNLOAD permission or ownership | Implemented, tested |
| No public or long-lived signed URLs; no-store headers | Implemented, tested |
| Row-locking strategy, lock order, recheck after locks | Implemented, tested on real PostgreSQL |
| Concurrent access vs revocation tests | Implemented, executed |
| HMAC-SHA256 hash chain, sequence numbers, head locking | Implemented, tested |
| SUCCESS / DENIED / FAILED / NOOP | Implemented, tested |
| Verification endpoint and script | Implemented, tested |
| External anchors (memory, file, Supabase) and verification | Implemented. Memory and file tested for real; **Supabase anchor store tested only against a stub** |
| Limits of tamper-evident logging documented | Below and in [SECURITY.md](SECURITY.md) |

Not done, deliberately: see [Remaining issues](#remaining-issues).

## Endpoints

All need a session cookie; all `POST`/`PUT`/`DELETE` need `Origin` and `X-CSRF-Token` (Module 2 rules).
`:id` must be a UUID, otherwise the answer is 404.

| Method and path | Who | Purpose |
| --- | --- | --- |
| `POST /api/documents` (multipart: `file`, optional `sha256`) | any user | Upload. 201 with metadata |
| `GET /api/documents` | any user | Documents I own, was shared, or administer (max 100) |
| `GET /api/documents/:id` | any relationship | Metadata. Owner and admins also get the share and admin lists |
| `DELETE /api/documents/:id` | owner, delegated admin | Delete, then purge bytes. `{deleted, purged}` |
| `GET /api/documents/:id/audit` | owner, delegated admin | Audit trail of this document (no IP addresses) |
| `PUT /api/documents/:id/permissions` `{email, level}` | owner, delegated admin | Create or change a share. `{changed, level}` |
| `DELETE /api/documents/:id/permissions/:userId` | owner, delegated admin | Revoke. `{changed}` |
| `PUT /api/documents/:id/admins` `{email}` | **owner only** | Appoint a delegated admin (the user must have role ADMIN) |
| `DELETE /api/documents/:id/admins/:adminId` | **owner only** | Remove the delegation |
| `POST /api/documents/:id/views` | VIEW, DOWNLOAD, owner | Start a view (15 min). One audit entry |
| `GET /api/documents/:id/views/:viewId/pages/:page` | same | One watermarked PNG. Rechecked every time |
| `GET /api/documents/:id/download` | DOWNLOAD, owner | The original bytes, as an attachment |
| `GET /api/admin/audit?limit&before` | global ADMIN | Page through the audit log |
| `POST /api/admin/audit/verify` | global ADMIN | Verify chain and anchors; records `AUDIT_VERIFIED`. 409 if broken |
| `POST /api/admin/audit/anchors` | global ADMIN | Write an anchor now |

Scripts (in `server/`): `npm run audit:verify` (read-only, exit 1 if broken), `npm run audit:anchor`,
`npm run user:manage -- <promote|demote|disable|enable> <email>` (uses the owner role),
`npm run smoke:supabase` (checks your real Supabase project).

## Authorization policy

One pure function, `policy/decide.ts`, decides everything.

| Relationship | metadata | view | download | share / revoke / delete / audit trail | appoint admins |
| --- | --- | --- | --- | --- | --- |
| Owner | yes | yes | yes | yes | yes |
| Delegated admin (role ADMIN and an active delegation for this document) | yes | no | no | yes | no |
| Shared VIEW | yes | yes | no | no | no |
| Shared DOWNLOAD | yes | yes | yes | no | no |
| Anyone else, including a global ADMIN | 404 | 404 | 404 | 404 | 404 |

- **404 when there is no relationship, 403 when there is one but it lacks the right.** A document that
  does not exist, is deleted, or belongs to someone else gives the same 404 with the same body.
- Access can be added by the owner only through a share (an admin can share to others, never to itself).
- **How I read "Owner-only sharing and revocation" together with "per-document admin delegation".**
  Your G4 says the owner *or an explicitly authorized admin* may share, revoke and delete. So: the
  owner always can; a delegated admin can too; nobody else. **Only the owner appoints or removes
  admins.** An admin cannot see the content. If you meant that admins may not share at all, it is a
  one-line change in `decide.ts` (remove `manage` from the admin branch) and the tests will tell you what to update.
- Delegation counts only while the user still has the ADMIN role, checked on every request.
- Admin accounts are never created through the API: `role` is not updatable by the runtime database role.
  Use `npm run user:manage -- promote <email>` with the owner connection.

## Locking protocol (G2)

Every transaction takes locks in this order, so deadlock is impossible:

1. `users` row of the actor, `FOR SHARE`: still ACTIVE?
2. `sessions` row of the actor, `FOR SHARE`: still alive (not logged out, not expired)?
3. `users` row of the other party (share recipient, admin to appoint), `FOR SHARE`
4. `documents` row: `FOR SHARE` to read content, `FOR UPDATE` to change anything (share, revoke, delete, admin)
5. the permission and delegation rows of that document
6. `audit_head`, `FOR UPDATE` (inside `audit.append`, always last)

Isolation is READ COMMITTED. When a row lock makes a statement wait, PostgreSQL re-reads the row after the
other transaction commits, so after step 4 the permission read is the committed truth at that instant.
A revocation holds the document `FOR UPDATE` until it commits; a content check holds it `FOR SHARE`.
They cannot overlap: either the revocation commits first (the check is denied) or the check commits
first (the access was legitimate when it happened).

**Slow work is not done under a lock.** Content responses run:

```
precheck (locked, short)  ->  fetch from storage, render pages  ->  FINAL CHECK (locked, short)  ->  send
```

If a revocation, deletion, logout or downgrade commits during the slow part, the final check sees it and
nothing is sent. The final check for a download also writes the single `DOCUMENT_DOWNLOADED` entry.

### What cannot be guaranteed
- **Bytes already delivered cannot be recalled.** A recipient who downloaded or screenshotted a page keeps it.
  Watermarks identify the viewer; they do not prevent copying.
- **An authorized in-flight response cannot be recalled.** Once the final check has committed, the bytes are
  released. A revocation that commits one millisecond later does not stop them. Holding a lock while a slow
  client downloads would make revocation wait for that client, which is the opposite of "immediate".
  The audit chain shows the order precisely (the success entry has a lower `seq` than the revocation).
- A view session grants nothing; it only groups page requests. It is deleted on revoke and delete, bound to
  one user, one login session and one document, and expires after 15 minutes.

## Audit log (G5)

- **Canonical record** (`audit/canonical.ts`): fixed field order, sorted metadata keys, safe integers only,
  timestamps as ISO strings. Reproducible from what PostgreSQL returns.
- **Hash:** `HMAC-SHA256(key, "trustvault-audit-v1\n" + canonical)`; `prevHash` is part of the record, which
  chains entries. Entry 1 links to 64 zeros. `keyId` is recorded so keys can be rotated later.
- **Append:** `audit.append(tx, ...)` locks `audit_head` `FOR UPDATE`, takes `seq = head + 1`, inserts. An
  `AFTER INSERT` trigger (SECURITY DEFINER) advances the head only if the entry continues it. The runtime role
  cannot write `seq` or `hash` of the head, and cannot UPDATE, DELETE or TRUNCATE entries; triggers also stop
  the owner role unless it deliberately disables them.
- **Atomic with the action:** a success entry is written in the same transaction as the change. If the entry
  cannot be written, the change rolls back (tested). Denials are written in a transaction that commits, and the
  HTTP error is thrown after the commit.
- **Outcomes:** `SUCCESS`; `DENIED` (not allowed, including probes of unknown ids and failed logins);
  `FAILED` (storage or rendering broke, integrity mismatch, rejected upload content); `NOOP` (already revoked,
  already shared at that level, already an admin, already anchored).
- **Verification** (`audit/verify.ts`, `POST /api/admin/audit/verify`, `npm run audit:verify`): recompute every
  HMAC, check each `prevHash`, sequence continuity, key ids, and that `audit_head` equals the last entry.
  Reports the first bad `seq`.
- **Anchors** (`audit/anchors.ts`): a signed `{seq, hash, keyId, anchoredAt}` written once to a separate store
  (memory for tests, a directory for `file`, a private bucket for `supabase`). Verification requires the chain to
  contain that entry with that hash, and requires every anchoring the chain claims to still exist outside the
  database. The server anchors every 10 minutes if something new happened (not in memory mode).

### What the audit log can and cannot do
- It **detects** edits, deletions, insertions, reordering and tail truncation by anyone without the HMAC key.
- Someone with **database write access and the HMAC key** can rewrite the chain consistently. The chain alone
  cannot tell (a test demonstrates this); anchors can, for everything up to the newest anchor.
- Entries written **after the newest anchor** can be removed together with a recomputed head by such an attacker.
  Anchoring more often narrows the window.
- It is **tamper-evident, not tamper-proof**. It does not stop a database administrator; it makes silent changes
  detectable if someone verifies and the anchors are kept out of the attacker's reach.
- If the anchor store uses the same credentials as the database host, the independence is only nominal. In
  production use a separate Supabase project or other storage (see `.env.example`).
- Because every audited action takes the head lock, audited actions are serialized. Fine at this scale; it is a
  throughput ceiling.
- Not audited on purpose: successful metadata reads and listings, successful page fetches after the audited view
  start (a *denied* page request is audited), rate-limited requests, malformed ids, and reads of the audit log
  itself (a denied attempt is audited). Document this if your reviewers want a stricter reading.

## Upload pipeline

1. Authenticated, CSRF-checked, rate-limited (20 per minute per user), multipart parsed into memory (10 MB cap).
2. Validate from bytes: magic number at offset 0, declared MIME must agree, client `sha256` (if sent) must match.
   Images are fully decoded (truncated files and decompression bombs, over 50 megapixels, are rejected). PDFs are
   loaded by PDFium inside a worker thread with a time limit and a concurrency cap; page count 1 to 50;
   encrypted PDFs are refused.
3. Write to private storage under `documents/<24 random bytes>`; read back and compare the hash.
4. Database transaction: create the row and the audit entry. On **any** failure the object is deleted (with retries).
5. Deletion: the transaction flips the status (unreadable from that instant) and audits; storage purge runs after
   commit and is retried every 5 minutes if it failed. Nothing is left readable and nothing is forgotten.

PDFs are rendered to images for VIEW, so scripts and links inside them never reach the viewer. A DOWNLOAD
gives the original file; this module does not scan it for malware.

## Files

New: `audit/{canonical,log,verify,anchors,services}.ts`, `policy/{decide,authorize}.ts`,
`storage/objectStore.ts`, `content/validate.ts`, `render/{pdfWorker.mjs,pdfRenderer,bitmapFont,watermark}.ts`,
`modules/{documents,sharing,content,admin}/*`, `cli/manageUser.ts`, `context.ts`;
scripts `audit-verify`, `audit-anchor`, `manage-user`, `smoke-supabase`, `copy-assets.mjs`;
migrations `20261209130000_core_backend`, `20261209130100_audit_read_actions`;
tests `policy`, `access`, `upload`, `revocation`, `audit`, `render`, `supabaseStores`, `manageUser`, plus helpers.

Modified: `app.ts` (new routers and injectable store, renderer and audit services), `index.ts` (private-bucket
checks, purge and anchor timers), `auth/routes.ts` and `auth/sessionService.ts` (audit entries for register,
login, logout, logout-all, in the same transactions), `config/env.ts` (anchor settings), `prisma/schema.prisma`
(three new audit actions, two indexes), `package.json`, `tsconfig.json`, `tests/env.test.ts` (fixture needs the new
anchor bucket; two tests added).

## Tests

Executed in this session against PostgreSQL 16 (Node 24.23): **22 files, 279 tests, 279 passed**, three
consecutive full runs. Module 1 and 2 tests (174) are unchanged and still pass.

| File | Tests | Covers |
| --- | --- | --- |
| `policy.test.ts` | 9 | the decision table, no database |
| `access.test.ts` | 21 | G1 IDOR and 404/403, G3 VIEW vs DOWNLOAD, G4 owner, admin, self-grant, DB triggers |
| `revocation.test.ts` | 16 | G2 lock ordering with held transactions, final recheck during slow reads, storms, no deadlock |
| `audit.test.ts` | 24 | G5 chain, triggers, tampering, anchors, one entry per action, atomicity, storage tampering |
| `upload.test.ts` | 17 | content validation, limits, cleanup, listing, deletion and purge retry |
| `render.test.ts` | 10 | PDF worker (timeout, concurrency, encrypted), watermark, file names |
| `supabaseStores.test.ts` | 4 | Supabase adapters against a **stub** SDK |
| `manageUser.test.ts` | 2 | operator promote / demote / disable |
| `env.test.ts` | 11 | two new tests for anchor settings |

The concurrency tests use real PostgreSQL row locks. They hold an uncommitted transaction on a second
connection, start the API call, assert that it is blocked, then commit and assert the outcome. A pausable
storage stub makes the "revoked during the slow part" case deterministic. A stress test races five downloads
against a revoke twelve times and checks, from both timing and the audit sequence, that nothing succeeded after
the revoke. The only things that are not real are the storage SDK and the clock where a test moves it.

**Mutation checks** (I broke the code on purpose and confirmed tests fail): dropping the final recheck, dropping
the document lock, dropping the session recheck, letting admins view, dropping the self-grant check, skipping the
SHA-256 check on read, not locking the audit head, letting VIEW download, ignoring `revokedAt`. All nine were
caught. Dropping only the document lock is caught by the "revocation waits for an in-flight check" and the
identical-shares tests, not by "access waits for an uncommitted revocation", because the permission row lock also
blocks that case: the two locks overlap on purpose.

## Remaining issues

1. **Supabase is unverified.** The sandbox cannot reach Supabase. Run `npm run smoke:supabase` with real
   credentials; it checks private buckets, write-once uploads, read-back and delete.
2. **Docker and the native Prisma engine were not run here** (blocked). Migrations were applied with Prisma's
   own WASM schema engine and tests ran on a local PostgreSQL 16 cluster. `prisma migrate deploy` and the Docker
   PostgreSQL 17 image are untested by me. Prisma's drift check could not run in this sandbox either.
3. **No email verification** (unchanged, see SECURITY.md). Share-by-email lets an authenticated user learn whether
   an email is registered; it is rate limited (60 per minute per user).
4. **Rate limits are in memory** (per process).
5. **One audit key** is configured; the chain format supports rotation (`keyId`) but there is no rotation tool.
6. **Audit throughput** is serialized by the head lock.
7. **Watermark font** is a built-in 5x7 bitmap font: capital letters, digits and a few symbols. Other characters
   in an email address appear as `?`.
8. **Pages are rendered on every request** (no cache, deliberately: nothing derived from the original is kept).
   PDF pages cost roughly 100 ms each.
9. **No storage quota per user** and no malware scanning.
10. Test database accumulates audit rows forever (the log is append-only even for the test owner); tests that
    check anchors use a time window for that reason (`anchorIgnoreBefore`, tests only).
