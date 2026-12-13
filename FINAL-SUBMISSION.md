# Final submission: TrustVault

Snovasys Fresher Hiring Challenge 2026, Recruitment II. Secure document sharing with private storage, VIEW and DOWNLOAD
permissions, immediate revocation, delegated admins and a tamper-evident audit log.

> Module 5 integration with the redesigned frontend: see docs/MODULE-5-INTEGRATION.md.

## 1. What is in the project

| Part | Where | Notes |
| --- | --- | --- |
| API | `server/` | Express 5, Prisma 7, PostgreSQL, Argon2id, server-side sessions, HMAC audit chain |
| Web app | `web/` | React 19, Vite 8, Tailwind 4, TypeScript; no secrets, no private data in browser storage |
| Database | `server/prisma/migrations/` | 6 migrations, two roles (owner, restricted runtime role) |
| Deployment | `Dockerfile`, `docker-compose.prod.yml`, `deploy/`, `.env.production.example` | prepared, **not deployed** |
| Docs | `README.md`, `THREATS.md`, `SECURITY-TEST-RESULTS.md`, `DEPLOYMENT.md`, `PROMPTS.md`, `docs/MODULE-1..4.md`, `docs/SECURITY.md` | |

Features: registration, login, sessions, logout and logout-all; upload of PDF, PNG and JPEG (10 MB, 50 pages); dashboard of owned,
shared and administered documents; sharing by email with VIEW or DOWNLOAD; change and revoke; watermarked server-rendered viewer;
download only with DOWNLOAD or ownership; delegated admins (owner appoints, admins manage but cannot read content);
document audit history; global audit verify and anchor for admins; deletion with storage purge.

## 2. Exact commands

Prerequisites: Node.js 24, npm, PostgreSQL 16+ (Docker is the easy route).

```bash
npm ci                    # install from the lockfile
npm run setup:env         # creates .env with random secrets (never overwrites)
npm run db:up             # PostgreSQL via Docker Compose (or use your own PostgreSQL, see README)
npm run db:generate       # Prisma client
npm run db:migrate        # apply migrations (dev database)
npm test                  # migrates the test database, runs server tests then web tests
npm run typecheck
npm run build
npm run dev:server        # http://localhost:3000
npm run dev:web           # http://localhost:5173 (open this origin)
```

Optional live browser check (needs both servers running and Playwright installed): `node web/e2e/live-check.mjs`.
Production: see DEPLOYMENT.md.

## 3. Results (executed 2026-12-10 in the authoring sandbox)

| Check | Result |
| --- | --- |
| Server tests, real PostgreSQL 16 | 286 passed, 0 failed (23 files) |
| Web tests | 63 passed, 0 failed (5 files) |
| Typecheck, production builds | clean / succeeded |
| Live browser journey on the production build under the production CSP | 30 of 30 |
| `npm audit` | 0 vulnerabilities |
| Docker Compose validation | dev and prod files valid |
| Clean copy (extracted ZIP, `npm ci`, typecheck, build, web tests, server tests on a fresh database) | `npm ci` 0 vulnerabilities, Prisma generate, typecheck and builds clean, web 63/63, server 286/286 (23 files) on a database migrated from the lockfile-installed copy |

Details and per-gate evidence: SECURITY-TEST-RESULTS.md.

## 4. Backend integrity

`server/src` compared with the Module 3 delivery: **unchanged**. Module 5 added only `server/tests/journey.test.ts` (7 tests),
deployment files, `deploy/`, and documents. The Module 4 frontend received one fix (viewer alt text) and a `preview` block in `web/vite.config.ts`.
No test was removed or loosened.

## 5. Known limitations (honest list)

1. No email verification: anyone can register any address (documented; UI warnings and a confirmation tick before sharing).
2. VIEW can be screenshotted; watermark deters, it does not prevent.
3. Audit is tamper-evident, not tamper-proof; an attacker with database access **and** the HMAC key can rewrite entries after the newest anchor.
4. Bytes already delivered cannot be recalled after revocation.
5. Rate limits are in memory (reset on restart, per instance).
6. No MFA, password reset, malware scanning, quotas, or concurrent-session cap.
7. The document API returns only the owner's id, so the UI cannot show the owner's name (smallest fix: add `displayName` to the document response).
8. Anchors use the same Supabase credentials as documents unless `ANCHOR_DRIVER=file` is used; a separate project would need a small code change.
9. Frontend: Chromium only; no automated accessibility audit.

## 6. Not verified (could not be run here)

Real Supabase Storage; `docker build` and `docker compose up` of the production stack; Caddy and automatic HTTPS; `prisma migrate deploy` inside Docker;
`NODE_ENV=production` boot with real settings; any real deployment. The deployment files are validated statically only.

## 7. Manual actions for you

- [ ] Create a Supabase project and two **private** buckets; copy URL and **secret** key.
- [ ] Choose a host with Docker and a DNS name pointing at it; open ports 80 and 443.
- [ ] Copy `.env.production.example` to `.env.production`; fill every value (generate secrets as the comments say); store a copy of `AUDIT_HMAC_KEY` safely.
- [ ] Run the deployment steps in DEPLOYMENT.md; check `/api/health`; register; promote the first admin with `admin-cli`.
- [ ] Run `./deploy/backup.sh` and test a restore once.
- [ ] If a step fails, send me the error text; none of these steps was run by me.
- [ ] Put the repository under Git without `.env`, `.env.production`, `node_modules`, `dist` (`.gitignore` already excludes them) and submit the link or ZIP as the challenge asks.
- [ ] Optional: take screenshots yourself; none were fabricated or included.

## 8. Submission checklist

- [x] Source for API, web app, migrations, tests
- [x] README with setup, commands, architecture
- [x] THREATS.md, SECURITY-TEST-RESULTS.md, DEPLOYMENT.md, PROMPTS.md
- [x] Hard gates G1 to G5 each mapped to executed tests
- [x] No secrets committed (`.env` ignored; only `*.example` files)
- [ ] Live deployment URL (requires your hosting and Supabase)
- [ ] Demo video or screenshots (requires you)
