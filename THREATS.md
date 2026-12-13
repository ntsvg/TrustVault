# Threat model

Scope: the TrustVault web app, API, database and file storage. Each row names the control and the test that exercises it
(test files are in `server/tests/` and `web/tests/`). "Residual" is what the control does not cover.

## Assets and actors

Assets: document bytes, document metadata, account credentials, sessions, the audit trail. Actors: anonymous visitor,
registered user without access, VIEW recipient, DOWNLOAD recipient, owner, delegated admin, global admin without delegation,
operator, an attacker with a stolen runtime database credential, an attacker with full database and key access.

## Threats and controls

| # | Threat | Control | Evidence | Residual |
| --- | --- | --- | --- | --- |
| T1 | Read or change another user's document by guessing ids (IDOR) | One pure decision function; identity only from the session; 404 for no relationship, 403 for missing right, identical 404 for real and fake ids | `access.test.ts` (G1), `journey.test.ts` | Existence of a document is revealed to people who already have a relationship (by design) |
| T2 | VIEW recipient obtains the original file | View routes return only server-rendered, watermarked PNGs; download needs DOWNLOAD or ownership; storage has no URL-minting method | `access.test.ts` (G3), `journey.test.ts` (page is a re-render, never the original bytes), live check (no `/download` request) | A VIEW user can photograph the screen or script screenshots; the watermark deters and identifies, it does not prevent |
| T3 | Access continues after revocation | Row locks in a fixed order; recheck after locking and again after slow work; view sessions die with the permission | `revocation.test.ts` (16 tests incl. real-lock races), `journey.test.ts` concurrent test, live check (Access ended) | Bytes already delivered, and a response whose final check committed just before the revoke, cannot be recalled |
| T4 | Delegated admin reads content or grants themselves access | Admin needs role ADMIN **and** per-document delegation; capabilities are manage-only; self-grant refused in code and by a database CHECK | `access.test.ts` (G4), `database.test.ts`, `journey.test.ts` | Owner can appoint any ADMIN-role account; a malicious global admin who is also delegated can share to a colleague (audited) |
| T5 | Non-owner appoints or removes admins | Owner-only route | `access.test.ts`, `journey.test.ts` | None known |
| T6 | Cross-site request forgery | `Origin` must equal `APP_ORIGIN` on every unsafe method, before the body is read; per-session HMAC CSRF token in a header; `SameSite=Lax` cookie | `csrf.test.ts` (20), `journey.test.ts` (all unsafe routes), web `client.test.ts` | Same-origin XSS would bypass CSRF (see T11) |
| T7 | Session theft or fixation | `__Host-` cookie, HttpOnly, Secure, SameSite=Lax; only the SHA-256 of the token is stored; new token on login replaces any old cookie; 30 min idle and 8 h absolute expiry; logout and logout-all | `login.test.ts`, `session.test.ts`, `logout.test.ts`, live check (cookie not readable by JS) | No concurrent-session cap, no device list, no MFA |
| T8 | Password guessing and credential stuffing | Argon2id (19 MiB, t=2); per-IP (20/15 min) and per-account (10/15 min) limits; uniform errors and timing for unknown accounts; 15 to 128 character passwords | `passwords.test.ts`, `login.test.ts`, `rateLimit.test.ts`, `registration.test.ts` | Limits are in memory and per instance; no breached-password list; a known account can be locked out for 15 min |
| T9 | SQL injection | Prisma parameterized queries; strict zod validation; uuid ids | `journey.test.ts` payload sweep over every input type: no 5xx, no row changes, tables intact, `pg_sleep` never ran | Raw SQL exists only in audit/lock helpers with bound parameters (reviewed, not formally proven) |
| T10 | Malicious or oversized upload | 10 MB cap before and after buffering; content sniffing (not MIME); PDF page count at most 50; encrypted and malformed PDFs refused; server-generated storage key; attachment-only download; rendering runs in a worker with a timeout | `upload.test.ts` (17), `render.test.ts`, `journey.test.ts` | No malware scanning; PDF parsing (pdfium WASM, sharp) is third-party code that could have its own bugs |
| T11 | XSS | React escaping; no `dangerouslySetInnerHTML`; strict CSP (`script-src 'self'`, no inline); files never rendered as HTML (images only, blob URLs) | Production build runs under the CSP with zero violations in the live check | Depends on CSP being served by the real proxy (not verified in a real deployment) |
| T12 | Tampering with the audit trail | Append-only for the runtime role (no UPDATE/DELETE/TRUNCATE, triggers also stop the owner); HMAC hash chain; external write-once signed anchors | `audit.test.ts` (24), `database.test.ts` | Tamper-**evident**, not tamper-proof. An attacker with DB access **and** the HMAC key can rewrite entries after the newest anchor undetected |
| T13 | Database credential theft | Runtime role has least privilege (cannot change schema, delete users/documents, edit audit rows, create admins); server refuses to start with a stronger role | `database.test.ts`, `deploy/verify-db-roles.mjs` on a fresh database | Stolen app credential can still read all rows and append (verifiably wrong) audit entries |
| T14 | Direct access to stored files | Private buckets only; startup refuses a public bucket; no public or signed URLs anywhere | `supabaseStores.test.ts` (fake client only), code review | Real Supabase behaviour is **not tested** here |
| T15 | Impersonation by unverified email | UI warns on registration and before every share, and requires an identity-confirmation tick | web tests; documented limitation | **Not fixed**: no email verification. Someone can register another person's address first |
| T16 | Cached private data on the client | `Cache-Control: no-store` on API; `cache: "no-store"` in fetch; no web storage or service worker; blob URLs revoked | web `client.test.ts` (nothing written to storage), live check | A browser extension or the user's own disk can still keep what is displayed or downloaded |
| T17 | Denial of service | Body limit 16 kB for JSON, 10 MB uploads, upload and content rate limits, bounded Argon2 pool | `rateLimit*.test.ts`, `upload.test.ts` | No network-level protection; in-memory limits reset on restart |
| T18 | Operator mistakes (weak config) | Config validated at boot and fails closed: https origin, supabase storage, durable anchors, UTC database, different keys | `env.test.ts` (11) | Operator can still choose weak secrets; documented generation commands |
| T19 | Supply chain | Exact-pinned dependencies, lockfile, `npm ci` | `npm audit`: 0 vulnerabilities at the time of the run | Audit data changes daily |

## Explicitly out of scope

Malware scanning, MFA, password reset, per-user quotas, application-level encryption of files at rest (storage-provider encryption is assumed),
protection from a malicious host or hypervisor, legal discovery workflows, and multi-instance shared rate limiting.
