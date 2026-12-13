# TrustVault

Secure document sharing: private uploads, View and Download permissions, immediate
revocation and a tamper-evident audit log.

## Documentation

[FINAL-SUBMISSION.md](FINAL-SUBMISSION.md) (start here: commands, results, limits, checklist),
[THREATS.md](THREATS.md), [SECURITY-TEST-RESULTS.md](SECURITY-TEST-RESULTS.md), [DEPLOYMENT.md](DEPLOYMENT.md),
[PROMPTS.md](PROMPTS.md), and per-module notes in `docs/`.

## Architecture

Browser (React app) -> one origin -> Express API -> PostgreSQL (restricted runtime role) and private Supabase Storage.
The API is the only trust boundary: every request is authenticated from an HttpOnly session cookie, state-changing requests
need the exact `Origin` and a per-session CSRF token, and one policy function decides every document action.
Viewing returns server-rendered, watermarked PNG pages; the original file is only sent to the owner or a DOWNLOAD recipient.
Every action is written to an HMAC hash-chained audit log, with signed anchors stored outside the database.

## Roadmap

| Module | Scope | Status |
| --- | --- | --- |
| 1 | Project Foundation | Done |
| 2 | Authentication and Sessions | Done |
| 3 | Core Backend and Security | Done |
| 4 | Frontend | Done |
| 5 | Integration, Testing and Deployment | Done, awaiting review (deployment prepared, not deployed) |

The backend (Module 3) provides accounts and sessions, document upload, sharing, secure view and
download, immediate revocation and the audit log. The web app (Module 4, `web/`) is the user
interface for all of it. Screens, API mapping and limits: [Module 4](docs/MODULE-4.md).

| Endpoint | Purpose |
| --- | --- |
| `GET /api/health` | Liveness and database check |
| `POST /api/auth/register`, `login`, `logout`, `logout-all`; `GET /api/auth/me` | Accounts and sessions |
| `POST /api/documents` | Upload a PDF, PNG or JPEG (10 MB, 50 pages) |
| `GET /api/documents`, `GET /api/documents/:id` | List and metadata |
| `DELETE /api/documents/:id` | Delete (owner or delegated admin) |
| `PUT /api/documents/:id/permissions`, `DELETE .../permissions/:userId` | Share and revoke |
| `PUT /api/documents/:id/admins`, `DELETE .../admins/:adminId` | Appoint and remove delegated admins (owner) |
| `POST /api/documents/:id/views`, `GET .../views/:viewId/pages/:page` | Watermarked page images |
| `GET /api/documents/:id/download` | Original file (DOWNLOAD permission or owner) |
| `GET /api/documents/:id/audit` | Audit trail of one document (owner, delegated admin) |
| `GET /api/admin/audit`, `POST /api/admin/audit/verify`, `POST /api/admin/audit/anchors` | Audit log (global ADMIN) |

Every unsafe request must send an `Origin` header equal to `APP_ORIGIN`; signed-in ones also the
`X-CSRF-Token`. Full details: [Module 3](docs/MODULE-3.md).

Operator commands (from `server/`): `npm run audit:verify`, `npm run audit:anchor`,
`npm run user:manage -- promote you@example.com` (needed to create the first admin),
`npm run smoke:supabase`.

## Setup

Requirements: Node.js 24 (LTS), npm, and Docker with Compose v2.

```bash
npm install
npm run setup:env        # writes .env with random passwords and keys
npm run db:up            # PostgreSQL 17 on 127.0.0.1:5432
npm run db:generate      # generates the Prisma client
npm run db:migrate       # applies migrations to the dev database (six so far)
npm test                 # migrates the test database, then runs the tests
npm run dev:server       # http://localhost:3000/api/health
npm run dev:web          # http://localhost:5173 (the TrustVault web app)
```

If port 5432 is taken, change `POSTGRES_PORT` **and** the four database URLs in `.env`.

The roles are created only when the database volume is first created. If you
regenerate `.env`, reset with `docker compose down -v` (this deletes local data).

Without Docker: use your own PostgreSQL 16 or newer and run, as a superuser,
`OWNER_DB_PASSWORD=... APP_DB_PASSWORD=... bash docker/postgres-init/01-roles.sh`
with the passwords from `.env`.

## Using the web app

Start the database, the server and the web app (three terminals, or `db:up` once):

```bash
npm run dev:server       # API on http://localhost:3000
npm run dev:web          # app on http://localhost:5173
```

Open **http://localhost:5173** (exactly this origin: it must equal `APP_ORIGIN`, and the session
cookie is `Secure`, which browsers accept on `localhost`). Vite proxies `/api` to the server, so the
browser only ever talks to one origin and no CORS is needed. Register, log in, upload, share.
To see the global audit screen, promote an account: `npm run user:manage -w server -- promote you@example.com`.

| Command | What it does |
| --- | --- |
| `npm test` | Server tests (PostgreSQL) then web tests |
| `npm run test:web` | Web tests only (Vitest + Testing Library, no database or server needed) |
| `npm run typecheck` | TypeScript for server and web |
| `npm run build` | Production build (`web/dist` is static files) |
| `node web/e2e/live-check.mjs` | Optional live browser check against a running server and web app (needs Playwright; not part of `npm test`) |

The frontend holds no secrets. Its only configuration is the dev proxy in `web/vite.config.ts`.
A production host must serve `web/dist` over HTTPS from the same origin as the API (or proxy `/api`)
and send security headers (CSP, `X-Content-Type-Options`, `Referrer-Policy`); see Module 5.

## Trying the API by hand

The session cookie is `Secure` and `__Host-` prefixed, so `curl`'s cookie jar will not send it over
plain `http://`. Copy the token from the `Set-Cookie` header and pass it yourself:

```bash
O="Origin: http://localhost:5173"; J="Content-Type: application/json"; B=http://localhost:3000/api/auth
curl -i -H "$O" -H "$J" -d '{"email":"me@example.com","displayName":"Me","password":"a long passphrase here"}' $B/register
curl -i -H "$O" -H "$J" -d '{"email":"me@example.com","password":"a long passphrase here"}' $B/login
curl -H "Cookie: __Host-tv_session=<token from Set-Cookie>" $B/me
curl -X POST -H "$O" -H "X-CSRF-Token: <csrfToken from login>" -H "Cookie: __Host-tv_session=<token>" $B/logout
```

In a browser use `http://localhost:5173` (browsers treat `localhost` as secure; Safari does not
accept `Secure` cookies from plain HTTP, so use Chrome or Firefox for development).

## Using Supabase as the database

Not yet tested against a real Supabase project.

1. In the SQL editor, run `CREATE ROLE trustvault_app LOGIN PASSWORD '<long random value>';`
   **before** migrating; the migration grants rights to this role.
2. Set `MIGRATION_DATABASE_URL` to the `postgres` user on a direct or session-mode
   connection (port 5432), and run `npm run db:migrate`.
3. Set `DATABASE_URL` to `trustvault_app`. Through the Supabase pooler the user name
   is `trustvault_app.<project-ref>`.
4. Switch the Data API off in the project settings.
5. Do not give the running server `MIGRATION_DATABASE_URL`.

## Versions

Exact versions are pinned in `package.json` and `package-lock.json`.

| Package | Version | Reason |
| --- | --- | --- |
| argon2 | 0.45.2 | Argon2id hashing (native, prebuilt binaries included) |
| cookie | 2.0.2 | Parses the `Cookie` header; its v2 API is `parseCookie` |
| Node.js | 24 LTS | Listed as supported by Prisma 7 |
| Prisma | 7.10.1 | Newest stable ORM; 8 is a release candidate, and npm's `prisma@latest` installs it |
| TypeScript | 6.0.3 | Satisfies Prisma's 5.4+; 7.0 is a new native compiler that this project does not need yet |
| Express | 5.3.0 | Async errors reach the error handler without wrappers |
| Vitest | 5.1.2 | Supports Node 24 |

`overrides.effect = 3.22.6` in the root `package.json` replaces a version with a
published advisory that Prisma's CLI depends on. Remove it once Prisma updates.

Added in Module 3: sharp 0.35.6 (image decoding and PNG output), @hyzyla/pdfium 3.0.1 (PDF rendering,
WebAssembly, runs in worker threads), multer 2.5.0 (uploads), @supabase/supabase-js 2.120.0 (storage);
dev: pdf-lib 1.17.1 (test PDFs). `npm audit` reported 0 vulnerabilities when they were added.

More: [Module 1](docs/MODULE-1.md), [Module 2](docs/MODULE-2.md), [Module 3](docs/MODULE-3.md) and [security status](docs/SECURITY.md).
