# Security test results

Every number below was produced by commands run in the authoring sandbox on 2026-12-10 (Linux, Node 24, PostgreSQL 16, Chromium).
Nothing is claimed that is not backed by one of these runs. Re-run them with the commands in section 1.

## 1. Commands and results

| Check | Command | Result |
| --- | --- | --- |
| Install from lockfile | `npm ci` | success, 0 vulnerabilities (`npm audit`) |
| Prisma generation | `npm run db:generate` (also part of `npm run build -w server`) | success (Prisma Client 7.10.1) |
| Migrations on an empty database | apply `server/prisma/migrations/*` (6 migrations) to a new database | all 6 applied; 9 tables created |
| Server tests (real PostgreSQL 16) | `npm run test:server` | **286 passed, 0 failed** (23 files; 279 from Modules 1 to 3 plus 7 new in `journey.test.ts`) |
| Web tests (Vitest, jsdom) | `npm run test:web` | **63 passed, 0 failed** (5 files) |
| Typecheck | `npm run typecheck` | server and web clean |
| Production builds | `npm run build` | server (`tsc` + worker copy) and web (Vite, about 312 kB JS) succeed |
| Live browser journey | `node web/e2e/live-check.mjs` against the real API and the **production web build** under the production CSP | **30 of 30** checks, no console errors, no CSP violations |
| Database role restrictions on a fresh database | `node deploy/verify-db-roles.mjs <owner-url> <app-url>` | app role denied: DROP, ALTER, UPDATE/DELETE/TRUNCATE on audit_entry, DELETE on users, CREATE TABLE; can SELECT |
| API with production-only dependencies | `npm ci --omit=dev -w server`, run built `dist` | starts and answers `/api/health` |
| Compose validation | `docker compose config -q` (dev with `.env`; prod with `.env.production.example`) | both valid; prod fails closed if a variable is missing; only `web` publishes ports |
| Clean-copy install (extracted ZIP) | `npm ci`, generate, typecheck, build, both test suites | all clean; web 63/63, server 286/286 |

Total automated tests: **349** (286 server + 63 web), plus 30 live browser checks and the manual verifications above.

## 2. Hard gates: where the evidence is

| Gate | Evidence (all executed) |
| --- | --- |
| **G1** unauthorized access / IDOR | `access.test.ts` G1 (401 everywhere without a session, identical 404 for real and fake ids, malformed ids, injected `userId`/`ownerId` ignored, denied attempts audited, disabled accounts), `journey.test.ts` (steps 5, 11, 13), live check (non-admin refused on `/admin/audit`, revoked user sees "not available") |
| **G2** immediate revocation | `revocation.test.ts`: row-lock ordering (access after commit denied; checks wait for uncommitted revocation; revocation waits for in-flight check), final recheck after slow work (download, page render, delete, logout, disable, downgrade), stress with real locks, audit order proves the cut-off; `journey.test.ts` concurrent hammer: nothing started after the revoke returned succeeded and no 5xx; live check: viewer shows "Access ended" and releases the image. **Scope:** bytes already delivered and responses whose last check had already committed cannot be recalled (test "scope of the guarantee") |
| **G3** VIEW never exposes original bytes | `access.test.ts` G3 (VIEW cannot download; no route reaches the original; every page is a PNG), `journey.test.ts` (PDF page contains no `%PDF`; PNG original is never equal to the VIEW page; no storage URL in the view response), live check (viewer never requested `/download`; page is a decoded PNG blob) |
| **G4** only owner appoints/removes admins | `access.test.ts` G4 group (including the database CHECK as defence in depth), `journey.test.ts` (delegated admin cannot appoint or remove, cannot self-grant, cannot view or download; removal ends powers at once), web tests (appoint/remove controls rendered for owner only) |
| **G5** append-only, tamper-evident audit | `audit.test.ts` + `database.test.ts`: runtime role cannot UPDATE/DELETE/TRUNCATE; triggers stop the owner; chain verification detects edit, delete, reorder, duplicate, unknown key, tail truncation and tampered head; anchors are write-once; a full rewrite by someone with the key is caught by the external anchor; concurrent appends stay contiguous. **Limits:** tamper-evident, not tamper-proof (see THREATS.md T12) |

## 3. Other required checks

| Area | Evidence |
| --- | --- |
| Session expiry | `session.test.ts` (30 min idle, 8 h absolute, activity extends, POST rejected before CSRF, disabled account) |
| Session fixation | `login.test.ts` "replaces a session cookie the browser already holds"; new random token per login |
| CSRF and Origin | `csrf.test.ts` (20), `journey.test.ts` (every unsafe route with wrong/missing Origin and wrong/missing/foreign token), web `client.test.ts` |
| Rate limiting | `rateLimit.test.ts`, `rateLimiter.test.ts`, `registration.test.ts` (per account, per IP, `X-Forwarded-For` ignored without a trusted proxy, window expiry). Seen live: registration limiter showed "Try again in 57 minutes" |
| SQL injection | `journey.test.ts` sweep: 7 payloads x 10 inputs (login, register, ids in paths, query params, share/admin bodies, file names): no 5xx, no registered injected user, tables intact, `pg_sleep` did not run |
| IDOR | `access.test.ts`, `journey.test.ts` |
| Upload validation, size and page limits | `upload.test.ts` (17), `journey.test.ts` (HTML disguised as PDF/PNG: 415; empty; 10 MB + 1: 413; 51 pages: 422; exactly 50 pages: 201; hostile file name cannot inject headers or paths) |
| Private storage | Storage interface has no URL-minting method; startup refuses public buckets (`supabaseStores.test.ts` uses a **fake** client; real Supabase not tested); no off-origin request in the live check |
| Audit mutation and truncation | `audit.test.ts`, `database.test.ts` (see G5) |
| Concurrent access and revocation | `revocation.test.ts`, `journey.test.ts`, real PostgreSQL row locks |
| Database runtime-role restrictions | `database.test.ts` (21), `deploy/verify-db-roles.mjs` on a freshly migrated database |

## 4. Not tested, or tested only partially

- Real Supabase Storage (bucket privacy check, upload, download): only a fake client is used.
- `docker build`, `docker compose up` of the production stack, the Caddyfile, automatic HTTPS and HSTS in a real browser.
- Production-mode boot with real configuration.
- Browsers other than Chromium; mobile devices; screen readers; automated accessibility scan.
- Load and soak testing; many server instances.
- External penetration test or formal verification.

## 5. Appendix: every server test (generated from the JSON report of the run above)

| File | Passed | Total |
| --- | --- | --- |
| `access.test.ts` | 21 | 21 |
| `app.test.ts` | 4 | 4 |
| `audit.test.ts` | 24 | 24 |
| `authSchema.test.ts` | 9 | 9 |
| `csrf.test.ts` | 20 | 20 |
| `database.test.ts` | 21 | 21 |
| `env.test.ts` | 11 | 11 |
| `errors.test.ts` | 10 | 10 |
| `journey.test.ts` | 7 | 7 |
| `login.test.ts` | 18 | 18 |
| `logout.test.ts` | 8 | 8 |
| `manageUser.test.ts` | 2 | 2 |
| `passwords.test.ts` | 11 | 11 |
| `policy.test.ts` | 9 | 9 |
| `rateLimit.test.ts` | 8 | 8 |
| `rateLimiter.test.ts` | 7 | 7 |
| `registration.test.ts` | 28 | 28 |
| `render.test.ts` | 10 | 10 |
| `revocation.test.ts` | 16 | 16 |
| `session.test.ts` | 18 | 18 |
| `supabaseStores.test.ts` | 4 | 4 |
| `timezone.test.ts` | 3 | 3 |
| `upload.test.ts` | 17 | 17 |

### `access.test.ts`
- G1: IDOR and unauthorized access every document endpoint returns 401 without a session
- G1: IDOR and unauthorized access a stranger gets the SAME 404 for a real document and a random id (no enumeration)
- G1: IDOR and unauthorized access a malformed id is 404, never a server error
- G1: IDOR and unauthorized access the user is taken from the session only: an injected userId/ownerId changes nothing
- G1: IDOR and unauthorized access denied attempts are audited with the real document id and outcome DENIED
- G1: IDOR and unauthorized access a user whose account is disabled loses access even with a live session
- G3: VIEW is not DOWNLOAD VIEW: can open a view and fetch watermarked pages, but download is 403
- G3: VIEW is not DOWNLOAD DOWNLOAD: gets the exact original bytes with attachment headers
- G3: VIEW is not DOWNLOAD the owner can download and view; downloading is audited once
- G3: VIEW is not DOWNLOAD downgrading DOWNLOAD to VIEW takes the download away at once; upgrading gives it
- G3: VIEW is not DOWNLOAD there is no way to reach the original through the view routes (every page is a PNG render)
- G4: owner-only sharing; delegated admins; no self grants a shared user, even with DOWNLOAD, cannot share, revoke, delete, appoint or read the audit trail (403)
- G4: owner-only sharing; delegated admins; no self grants nobody can grant themselves access (owner included); the database CHECK is a backstop
- G4: owner-only sharing; delegated admins; no self grants the database refuses a permission row for the owner (defence in depth)
- G4: owner-only sharing; delegated admins; no self grants only the owner appoints admins, and only users with role ADMIN can be appointed
- G4: owner-only sharing; delegated admins; no self grants an admin who is NOT delegated has no access to anything (404), however privileged the role
- G4: owner-only sharing; delegated admins; no self grants a delegated admin can share, revoke, delete and read the trail, but cannot view or download, nor self-grant
- G4: owner-only sharing; delegated admins; no self grants removing the delegation, or demoting the user, ends the admin's powers immediately
- G4: owner-only sharing; delegated admins; no self grants the database refuses to appoint a non-ADMIN or the owner as document admin
- G4: owner-only sharing; delegated admins; no self grants sharing validates the recipient: unknown, disabled, and owner are refused and audited
- G4: owner-only sharing; delegated admins; no self grants rejects malformed share bodies (extra fields, bad level) with 400

### `app.test.ts`
- application skeleton reports health through the restricted database role
- application skeleton sends security headers and does not advertise Express
- application skeleton returns generic JSON for unknown routes and bad bodies
- application skeleton accepts the runtime role at startup and rejects the owner role

### `audit.test.ts`
- canonical form and HMAC is independent of key order and deterministic
- canonical form and HMAC changes if ANY field changes
- canonical form and HMAC refuses floats and non-JSON metadata
- append-only chain in PostgreSQL concurrent appends get distinct, contiguous sequence numbers and a valid chain
- append-only chain in PostgreSQL a rolled-back transaction leaves no entry and no gap
- append-only chain in PostgreSQL the runtime role cannot UPDATE, DELETE or TRUNCATE audit entries, nor touch the head
- append-only chain in PostgreSQL even the table OWNER cannot update or delete (triggers), without deliberately disabling them
- append-only chain in PostgreSQL the database refuses an entry that does not continue the chain
- verification detects tampering passes on the real chain
- verification detects tampering detects an edited field, a deleted entry, a reordered pair, a duplicated entry, and an unknown key
- verification detects tampering detects truncation of the tail (head no longer matches) and a tampered head
- verification detects tampering a wrong HMAC key (an attacker without the key) cannot produce a chain that verifies
- verification detects tampering detects a REAL change made in the database by someone who disables the triggers (and recovers after restore)
- external anchors anchors the head, verifies, and does not re-anchor when only the anchoring itself is new
- external anchors anchors are write-once
- external anchors detects a forged anchor, a deleted anchor, and a malformed one
- external anchors an attacker who HAS the key and rewrites the whole chain passes chain verification but is caught by the anchor
- external anchors detects a real rewrite of the anchored head made directly in the database
- admin audit endpoints non-admins are refused and the refusal is audited; admins can read, verify and anchor
- admin audit endpoints verify answers 409 and records FAILED when the chain is broken
- G5: exactly one audit entry per security action authentication events
- G5: exactly one audit entry per security action every document action, with the right outcome, actor, target and document
- G5: exactly one audit entry per security action an action that fails and rolls back leaves NO success entry and NO change (atomic with the audit)
- G5: exactly one audit entry per security action storage tampering is detected: the stored bytes no longer match the recorded SHA-256 (502, FAILED audit, nothing sent)

### `authSchema.test.ts`
- password hash column accepts an Argon2id hash
- password hash column rejects a plaintext password
- password hash column rejects a bcrypt hash
- password hash column rejects an Argon2i hash
- password hash column rejects an empty string
- password hash column rejects an Argon2id hash with trailing text
- session lifetime allows exactly 8 hours and rejects anything longer
- session lifetime rejects a session that expires before it starts
- session lifetime the runtime role cannot extend a session's expiry

### `csrf.test.ts`
- CSRF layer 1: Origin check (all state-changing requests) rejects login from a foreign origin, creating no session
- CSRF layer 1: Origin check (all state-changing requests) rejects login from the literal origin null, creating no session
- CSRF layer 1: Origin check (all state-changing requests) rejects login from our origin with a trailing slash, creating no session
- CSRF layer 1: Origin check (all state-changing requests) rejects login from our host on another port, creating no session
- CSRF layer 1: Origin check (all state-changing requests) rejects login from our origin over another scheme, creating no session
- CSRF layer 1: Origin check (all state-changing requests) rejects login from a look-alike prefix, creating no session
- CSRF layer 1: Origin check (all state-changing requests) rejects a state-changing request with no Origin header
- CSRF layer 1: Origin check (all state-changing requests) rejects before the body is read: even malformed JSON from a foreign origin gets 403
- CSRF layer 1: Origin check (all state-changing requests) does not apply to safe methods
- CSRF layer 2: token (all authenticated state-changing requests) rejects a missing token with 403 and does not perform the action
- CSRF layer 2: token (all authenticated state-changing requests) rejects a wrong token
- CSRF layer 2: token (all authenticated state-changing requests) rejects an empty token
- CSRF layer 2: token (all authenticated state-changing requests) rejects a truncated token
- CSRF layer 2: token (all authenticated state-changing requests) rejects the session token itself used as a CSRF token
- CSRF layer 2: token (all authenticated state-changing requests) rejects a token that belongs to a different session
- CSRF layer 2: token (all authenticated state-changing requests) rejects a token from an earlier session of the same user
- CSRF layer 2: token (all authenticated state-changing requests) accepts the right token
- CSRF layer 2: token (all authenticated state-changing requests) checks the session first: no cookie gives 401, not a CSRF error
- CSRF layer 2: token (all authenticated state-changing requests) derives the token as HMAC-SHA256 of the session token under the server secret
- CSRF layer 2: token (all authenticated state-changing requests) gives every session a different token

### `database.test.ts`
- audit log is append-only runtime role cannot run: UPDATE audit_entry SET "ip" = $$x$$
- audit log is append-only runtime role cannot run: DELETE FROM audit_entry
- audit log is append-only runtime role cannot run: TRUNCATE audit_entry
- audit log is append-only triggers also stop the table owner
- audit log is append-only a correct entry advances the head
- audit log is append-only rejects an entry that skips a number
- audit log is append-only rejects an entry that links to the wrong hash
- audit log is append-only runtime role cannot rewind, replace or remove the head
- least privilege cannot create or promote an admin
- least privilege cannot change a document's "ownerId" = "ownerId"
- least privilege cannot change a document's "storageKey" = $$x$$
- least privilege cannot change a document's "sha256" = "sha256"
- least privilege cannot delete from users
- least privilege cannot delete from documents
- least privilege cannot delete from permissions
- least privilege cannot delete from document_admins
- least privilege cannot change the schema or read migration history
- integrity constraints rejects a self-grant and a second row for the same user
- integrity constraints rejects an email that is not normalised
- integrity constraints rejects a deleted status without a deletion time
- row locks used by revocation a reader's FOR SHARE lock makes a revoker's FOR UPDATE wait

### `env.test.ts`
- environment validation accepts a valid configuration
- environment validation rejects a short secret
- environment validation rejects a reused secret
- environment validation rejects an origin with a path
- environment validation rejects http in production
- environment validation rejects memory storage in production
- environment validation rejects missing Supabase settings
- environment validation rejects a publishable key
- environment validation never prints secret values in errors
- anchor settings defaults the anchor driver to the storage driver, and needs its own settings
- anchor settings refuses memory anchors in production

### `errors.test.ts`
- error handling answers malformed JSON with a generic 400
- error handling answers an oversized body with 413
- error handling hides internal errors: a database failure gives a generic 500 with no details
- error handling does not turn a failed login into a server error
- security headers are present on a successful login
- security headers are present on a failed login
- security headers are present on an unauthorized request
- security headers are present on a blocked cross-origin request
- security headers sets no CORS headers, so other sites cannot read responses
- secrets never leave the server no response body contains a password, a hash or a session token

### `journey.test.ts`
- full journey (steps 1 to 15) register, login, upload three formats, share, view, download, revoke, delegate, audit, logout
- upload validation through the API rejects wrong content (type spoofing), empty files, oversize and too many pages; accepts exactly the limits
- upload validation through the API a hostile file name cannot escape: it is stored under a generated key and sent only as an attachment
- SQL injection sweep no payload in any input reaches the database as SQL: no 500s, no rows changed, tables intact
- Origin and CSRF on the real routes every state-changing route refuses a wrong or missing Origin and a wrong or missing CSRF token
- Origin and CSRF on the real routes another user's CSRF token does not work on my session
- concurrent access while revoking (real PostgreSQL) once the revoke has returned, no content request succeeds; before it, requests are served or refused, never 5xx

### `login.test.ts`
- successful login returns the user and a CSRF token, and sets the session cookie
- successful login sets a cookie that is HttpOnly, Secure, SameSite=Lax, host-only and 8 hours long
- successful login never puts the session token in the response body
- successful login stores only the SHA-256 of the token, with an 8-hour absolute expiry
- successful login accepts the email in any case, with spaces around it
- successful login issues a different token on every login
- successful login replaces a session cookie the browser already holds (no session fixation)
- invalid credentials answers 401 with no session for a wrong password, an unknown email and a disabled account
- invalid credentials gives the same answer in all three cases, so nothing about the account is revealed
- invalid credentials does not create a session for a disabled account
- invalid credentials still runs a full password verification for an unknown email (against a dummy hash)
- invalid credentials verifies exactly once for a known email too
- invalid credentials rejects a missing password with 400
- invalid credentials rejects an empty password with 400
- invalid credentials rejects an invalid email with 400
- invalid credentials rejects a huge password with 400
- invalid credentials rejects an unexpected field with 400
- invalid credentials rejects a non-string password with 400

### `logout.test.ts`
- logout ends the current session, clears the cookie and answers 204
- logout makes the old cookie useless immediately
- logout leaves the user's other sessions alone
- logout answers 401 when nobody is signed in
- logout answers 401 a second time with the same cookie
- logout from all sessions ends every session of this user and no one else's
- logout from all sessions ignores a userId in the body: it only ever affects the caller
- logout from all sessions requires a signed-in user

### `manageUser.test.ts`
- manageUser (owner role) promotes, demotes, disables (ending all sessions) and enables, one audit entry each
- manageUser (owner role) the runtime role cannot change a role at all (so no web request can promote anyone)

### `passwords.test.ts`
- password hashing produces Argon2id with 19 MiB, 2 iterations, 1 lane
- password hashing uses a different random salt every time
- password hashing verifies the right password and rejects others
- password hashing treats a malformed stored hash as a failed check, not a crash
- password hashing treats composed and decomposed characters as the same password (NFKC)
- password hashing has a dummy hash with the same cost parameters that no guess matches
- password length rule (15 to 128 characters) 14 characters -> false
- password length rule (15 to 128 characters) 15 characters -> true
- password length rule (15 to 128 characters) 128 characters -> true
- password length rule (15 to 128 characters) 129 characters -> false
- password length rule (15 to 128 characters) counts an emoji as one character

### `policy.test.ts`
- decide() owner can do everything
- decide() shared VIEW: metadata + view only
- decide() shared DOWNLOAD: metadata + view + download, never manage
- decide() delegated admin: metadata + manage, but NOT view/download/appoint
- decide() a global ADMIN without delegation has no access at all (404)
- decide() a delegation stops counting once the user is no longer ADMIN
- decide() a delegated admin who is also shared DOWNLOAD gets the union
- decide() unrelated users and missing documents are both 404 (no enumeration)
- decide() a related user lacking the capability gets 403

### `rateLimit.test.ts`
- login rate limit per account (10 attempts / 15 minutes) blocks the 11th attempt with 429 and Retry-After, even with the right password
- login rate limit per account (10 attempts / 15 minutes) does no password hashing for a blocked attempt
- login rate limit per account (10 attempts / 15 minutes) lets the person in again once the 15-minute window has passed
- login rate limit per account (10 attempts / 15 minutes) counts attempts on unknown emails too, so blocking does not reveal which accounts exist
- login rate limit per account (10 attempts / 15 minutes) is reset by a successful login
- login rate limit per account (10 attempts / 15 minutes) does not block other accounts
- login rate limit per IP address (20 attempts / 15 minutes) blocks the 21st attempt from one address but not from another
- login rate limit per IP address (20 attempts / 15 minutes) ignores X-Forwarded-For when no proxy is trusted, so it cannot be used to dodge the limit

### `rateLimiter.test.ts`
- RateLimiter allows up to max, then blocks with a retry time
- RateLimiter counts each key separately
- RateLimiter allows again once the window has passed
- RateLimiter does not extend the window when blocked attempts keep arriving
- RateLimiter reports the remaining wait, rounded up
- RateLimiter reset clears a key
- RateLimiter stays within its key limit, dropping the oldest entries first

### `registration.test.ts`
- registration creates an account and returns only public fields
- registration does not log the new user in
- registration stores an Argon2id hash and never the password
- registration normalises the email: trimmed and lower case
- registration rejects a duplicate email, whatever its case
- registration handles two simultaneous registrations of one email: one wins, one gets 409
- registration validation rejects a missing email
- registration validation rejects an invalid email
- registration validation rejects an email longer than 254 characters
- registration validation rejects a missing name
- registration validation rejects a blank name
- registration validation rejects a name over 80 characters
- registration validation rejects a name with a control character
- registration validation rejects a name with a bidirectional override
- registration validation rejects a 14-character password
- registration validation rejects a 129-character password
- registration validation rejects a non-string password
- registration validation accepts the 15 and 128 character limits
- registration validation rejects a password equal to the email address
- registration validation does not echo the submitted password in an error
- registration validation rejects a client-supplied role and creates nothing
- registration validation rejects a client-supplied id and creates nothing
- registration validation rejects a client-supplied status and creates nothing
- registration validation rejects a client-supplied userId and creates nothing
- registration validation rejects a client-supplied passwordHash and creates nothing
- registration validation rejects an empty body and a non-JSON body
- registration rate limit allows 10 registrations per hour from one address, then answers 429
- registration origin check rejects a request without our Origin and creates nothing

### `render.test.ts`
- PDF worker counts pages and renders a page to pixels
- PDF worker rejects garbage, encrypted files and out-of-range pages with typed errors
- PDF worker kills a job that runs too long
- PDF worker limits concurrency, queues the rest, and sheds load when the queue is full
- watermark outputs a PNG that differs per viewer, and is capped in size
- watermark actually draws on the page (pixels change) and removes metadata
- watermark copes with tiny pages
- validation helpers sniffs by magic number only
- validation helpers maps an encrypted PDF to a clear 422
- validation helpers cleans file names

### `revocation.test.ts`
- revocation: ordering guarantees from row locks access that starts AFTER a revocation commits is denied
- revocation: ordering guarantees from row locks an access check waits for an UNCOMMITTED revocation, and is denied once it commits
- revocation: ordering guarantees from row locks a revocation waits for an in-flight access check (it does not slip in half-way), then takes effect
- revocation: the final recheck after slow work download: revoked while the bytes are being fetched -> nothing is sent, DENIED is audited, no SUCCESS entry
- revocation: the final recheck after slow work view page: revoked while rendering -> no image is sent
- revocation: the final recheck after slow work view page: an existing view session stops working the moment access is revoked (and its rows are removed)
- revocation: the final recheck after slow work re-sharing after a revocation does NOT revive the old view session
- revocation: the final recheck after slow work document deleted while the bytes are being fetched -> not sent
- revocation: the final recheck after slow work logout while the bytes are being fetched -> not sent (401)
- revocation: the final recheck after slow work account disabled while the bytes are being fetched -> not sent (401)
- revocation: the final recheck after slow work downgrade DOWNLOAD -> VIEW while fetching -> download not sent (403)
- revocation: concurrent stress on real locks accesses racing a revocation: nothing starting after the revoke response succeeds, and the audit order proves the cut-off
- revocation: concurrent stress on real locks concurrent identical shares and revokes: exactly one effective change, the rest are NOOP
- revocation: concurrent stress on real locks a mixed storm of shares, revokes, views, downloads, admin changes and deletes never deadlocks or returns 500
- revocation: scope of the guarantee bytes already delivered are out of reach: the audit shows the download fully preceded the revoke
- revocation: scope of the guarantee view sessions are tied to one user, one login session and one document, and expire

### `session.test.ts`
- /api/auth/me returns the signed-in user and a CSRF token, and nothing secret
- /api/auth/me takes identity only from the session, never from headers or the query string
- unauthorized access answers 401 without a cookie
- unauthorized access answers 401 for a malformed cookie
- unauthorized access answers 401 for a token of the wrong length
- unauthorized access answers 401 for an empty cookie
- unauthorized access answers 401 for an unrelated cookie
- unauthorized access answers 401 and clears the cookie for a well-formed token that does not exist
- unauthorized access accepts the session only in the exact cookie name, and never as a bearer token
- session expiry expires after 30 minutes without use (idle timeout)
- session expiry stays valid just inside the idle limit
- session expiry is extended by activity: use refreshes the idle clock
- session expiry does not write to the database on every request
- session expiry expires after 8 hours however active the session is (absolute timeout)
- session expiry rejects an expired session on a POST as well, before any CSRF or action
- session expiry rejects the session of an account that has since been disabled
- session expiry follows the application clock, so a clock set 31 minutes ahead expires the session
- session purge deletes only expired sessions

### `supabaseStores.test.ts`
- SupabaseObjectStore (stubbed SDK) uploads as opaque octet-stream with upsert disabled, reads back, deletes
- SupabaseObjectStore (stubbed SDK) refuses a public bucket
- SupabaseAnchorStore (stubbed SDK) is write-once and lists every anchor across pages
- SupabaseAnchorStore (stubbed SDK) refuses a public anchor bucket

### `timezone.test.ts`
- database time zone is UTC for the application's connections, set by the migrations
- database time zone round-trips a timestamp exactly
- database time zone makes the server refuse a connection that is not in UTC

### `upload.test.ts`
- upload: accepted files stores a PDF, a PNG and a JPEG with server-computed metadata
- upload: accepted files uses a server-generated storage key that contains no client input, and stores bytes privately
- upload: accepted files verifies a client-supplied SHA-256 and rejects a wrong one
- upload: content validation (not just MIME) rejects files whose bytes are not PDF/PNG/JPEG, whatever the name or MIME says
- upload: content validation (not just MIME) rejects a PNG uploaded with a JPEG content type, and a JPEG renamed .pdf
- upload: content validation (not just MIME) rejects a truncated image and a PDF with a valid header but a broken body
- upload: content validation (not just MIME) rejects a PDF with leading junk before %PDF-
- upload: content validation (not just MIME) accepts a 50-page PDF and rejects a 51-page PDF
- upload: content validation (not just MIME) rejects files over 10 MB with 413 and an empty file with 400
- upload: content validation (not just MIME) requires authentication and the CSRF token
- upload: cleanup and audit removes the stored object when the database transaction fails
- upload: cleanup and audit records exactly one DOCUMENT_UPLOADED entry per upload attempt: SUCCESS, or FAILED with a reason
- upload: cleanup and audit fails storage-side integrity: a storage error is reported as 502, leaves no row, and is audited FAILED
- listing and metadata lists only documents the caller owns, has been shared, or administers
- listing and metadata returns metadata (and the share list to managers only)
- secure deletion makes the document unreachable at once and purges the stored bytes
- secure deletion keeps the document unreadable and retries the purge later when storage is down
