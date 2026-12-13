# Deployment

**Status: prepared and statically validated, not deployed.** Nothing here was run against a real server,
domain, Supabase project or certificate authority. Section 9 lists exactly what was and was not verified.

## 1. Architecture in production

```
Internet --HTTPS 443--> Caddy (web container: static app + TLS + security headers)
                          |  /api/*  (private network "edge")
                          v
                        api container (Node 24, Express, runs as user "node", read-only filesystem)
                          |  (private network "internal", no route to the internet)        \
                          v                                                                  \--> Supabase Storage (HTTPS): documents bucket, anchors bucket
                        PostgreSQL 17 (db container, no published port, volume pgdata)
```

Only Caddy publishes ports (80, 443). The browser sees a single origin, so no CORS is configured or needed.
`APP_ORIGIN` is exactly `https://<SITE_ADDRESS>`, and every state-changing request must carry that `Origin`.

## 2. What you must provide (nothing here can be invented for you)

| Need | Details |
| --- | --- |
| A Linux host with Docker Engine 24+ and Compose v2 | Ports 80 and 443 open to the internet. Any VPS works. |
| A DNS name | An `A`/`AAAA` record pointing at the host. Caddy gets a Let's Encrypt certificate automatically. |
| A Supabase project | Two **private** buckets: `trustvault-documents` and `trustvault-anchors`. Use the **secret** key (`sb_secret_...`), never the publishable key; the API refuses to start with a publishable key or with a public bucket. Best practice: put the anchors bucket in a **different** Supabase project, so database or storage compromise in one place cannot rewrite both (then adjust `SUPABASE_URL` handling: see "Limits" below). |
| Secrets | `CSRF_SECRET`, `AUDIT_HMAC_KEY` (32 random bytes, base64, different from each other), three database passwords. Generate with `openssl rand -base64 32` and `openssl rand -hex 24`. |

Not needed: an email service (TrustVault sends no email; see the email-verification limitation).

Limits of the shipped configuration: the compose file uses one Supabase project for both buckets. The code supports
`ANCHOR_DRIVER=file` (a directory on a different volume or machine) as an alternative; a separate project for anchors
would need a code change because the anchor store reuses `SUPABASE_URL` and `SUPABASE_SECRET_KEY`. This is listed as incomplete in FINAL-SUBMISSION.md.

## 3. First deployment

```bash
git clone <your repo> && cd trustvault
cp .env.production.example .env.production      # fill in every value; chmod 600 .env.production
node deploy/check-env.mjs .env.production                                         # needs `npm ci && npm run build -w server`; checks the format and the API's boot rules
docker compose --env-file .env.production -f docker-compose.prod.yml config -q   # validates; fails if a value is missing
docker compose --env-file .env.production -f docker-compose.prod.yml up -d --build
docker compose --env-file .env.production -f docker-compose.prod.yml ps          # db, api and web should be healthy
curl -fsS https://$SITE_ADDRESS/api/health                                        # {"status":"ok"}
```

What happens, in order: `db` starts and, on its first start only, creates the two roles and the database
(`docker/postgres-init-prod/01-roles.sh`); `migrate` applies migrations as `trustvault_owner` and exits; `api` starts as
`trustvault_app` and **refuses to start** if the role is too powerful, the database is not in UTC, a bucket is public,
`APP_ORIGIN` is not https, storage is not Supabase, or anchors are in memory; `web` starts when `api` is healthy.

Create the first global admin (needed only for the audit screen), then register normally through the site first:

```bash
docker compose --env-file .env.production -f docker-compose.prod.yml --profile tools run --rm admin-cli \
  npx tsx scripts/manage-user.ts promote you@example.com
```

## 4. Environment variables (production)

| Variable | Meaning |
| --- | --- |
| `SITE_ADDRESS` | Public host name. Compose derives `APP_ORIGIN=https://$SITE_ADDRESS` |
| `POSTGRES_SUPERUSER_PASSWORD`, `OWNER_DB_PASSWORD`, `APP_DB_PASSWORD` | Used by the `db` container on first start. Changing them later does not change an existing database; use `ALTER ROLE` |
| `CSRF_SECRET` | HMAC key for CSRF tokens. Rotating it invalidates open CSRF tokens only (users reload) |
| `AUDIT_HMAC_KEY`, `AUDIT_KEY_ID` | Audit chain key. **Never lose it**: old entries cannot be verified without it. To rotate, use a new `AUDIT_KEY_ID`; see MODULE-3.md |
| `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `SUPABASE_BUCKET`, `SUPABASE_ANCHOR_BUCKET` | Private storage |
| (fixed by compose) `NODE_ENV=production`, `TRUST_PROXY=1`, `STORAGE_DRIVER=supabase`, `ANCHOR_DRIVER=supabase` | `TRUST_PROXY=1` because exactly one proxy (Caddy) is in front. A wrong value breaks per-IP rate limiting |

No variable is read by the browser. The frontend contains no secrets and no configuration.

## 5. Security properties of this deployment (by configuration)

- HTTPS only: Caddy redirects 80 to 443 and sends HSTS. The session cookie is `__Host-` prefixed, `Secure`, `HttpOnly`, `SameSite=Lax`.
- Security headers: CSP (`default-src 'self'`, no inline script or style, `frame-ancestors 'none'`, `object-src 'none'`), `nosniff`, `Referrer-Policy: no-referrer`, `Permissions-Policy`. API responses are `Cache-Control: no-store`.
- Database: not published, internal network without internet access; the API connects as `trustvault_app` (cannot alter schema, update/delete/truncate audit rows, delete users or documents; verified by tests and `deploy/verify-db-roles.mjs`).
- Containers: API runs as non-root, read-only root filesystem, all capabilities dropped, `no-new-privileges`.
- Secrets live only in `.env.production` on the host (git-ignored; `.env.*` is in `.gitignore` except the two `*.example` files).

## 6. Health checks

`GET /api/health` runs `SELECT 1`; the API container's Docker `HEALTHCHECK` calls it; `web` waits for `api` to be healthy.
The `web` (Caddy) container also has a `HEALTHCHECK` (Caddy's localhost-only admin endpoint answering).
Add an external uptime monitor on `https://<SITE_ADDRESS>/api/health`. Operators can also run the audit verification:
`GET/POST` through the admin screen, or on the host `docker compose ... --profile tools run --rm admin-cli npx tsx scripts/audit-verify.ts`.
Schedule it (cron) and alert on a non-zero exit.

## 7. Safe upgrade and rollback

Upgrade:
1. `./deploy/backup.sh` and copy the dump off the host.
2. `git pull`, review new files in `server/prisma/migrations/` (migrations here are additive).
3. `docker compose --env-file .env.production -f docker-compose.prod.yml up -d --build`. The `migrate` service runs first; if it fails, `api` is not replaced and the old containers keep serving.
4. Check `ps`, `/api/health`, log in, open a document.

Rollback: redeploy the previous git revision with the same command. **Migrations are forward-only**: if a release included a
migration, rolling the application back is only safe when the migration was additive; otherwise restore the database backup
taken in step 1 (this loses data written after the backup). Test restores before you need them.

## 8. Backup and recovery

| Data | Where | How |
| --- | --- | --- |
| Users, permissions, audit chain | PostgreSQL volume `pgdata` | `./deploy/backup.sh` (custom-format `pg_dump`); schedule daily, keep copies off the host, encrypt them (they contain password hashes and the audit trail) |
| Document files | Supabase Storage bucket | Use Supabase's backup/replication features or periodically copy the bucket. The database dump does **not** contain file bytes |
| Audit anchors | Anchors bucket | Never delete. They are what makes a full-database rewrite detectable |
| Secrets | Your password manager | `.env.production`, especially `AUDIT_HMAC_KEY` |

Restore (new host or after loss). `deploy/restore.sh` stops `api` and `web`, restores into `db`, then starts everything again
(it asks for confirmation; `--yes` skips it):
```bash
docker compose --env-file .env.production -f docker-compose.prod.yml up -d db   # only needed on a brand-new host
./deploy/restore.sh trustvault-YYYYMMDDTHHMMSSZ.dump
```
After a restore, run the audit verification: the chain is checked against the anchors, which will reveal if the restored
database is older than the newest anchor (entries after the backup are then reported as missing, which is expected and honest).
Restored grants come from the dump; if the roles lack privileges anyway, `up` re-runs the migrations, and `node deploy/verify-db-roles.mjs <owner-url> <app-url>` on a scratch database shows the expected limits.

## 9. What was and was not verified

Verified in the authoring sandbox (see SECURITY-TEST-RESULTS.md for the commands and output):
- `docker compose config -q` passes for `docker-compose.yml` (with `.env`) and `docker-compose.prod.yml` (with `.env.production.example`), and fails closed when a required variable is missing.
- Only `web` publishes ports (80, 443) in the rendered production configuration.
- The API starts with **production-only** dependencies (`npm ci --omit=dev -w server` plus the built `dist`) and answers `/api/health` (run against local PostgreSQL in development mode).
- All six migrations apply to an empty database; the runtime role cannot alter schema, touch audit rows or delete users.
- Backup/restore: the same `pg_dump`/`pg_restore` flags used by `deploy/backup.sh` and `deploy/restore.sh` restored a wiped table on a scratch database, kept `trustvault_owner` as owner, and the app role kept its limits (the scripts themselves need Docker and were only syntax-checked).
- `deploy/check-env.mjs` rejects the example file, a publishable Supabase key and identical buckets, and accepts a well-formed file.
- With `NODE_ENV=production`, the API refuses dev-style settings and refuses to boot when the storage bucket is unreachable (fail closed).
- The production web build runs under the exact CSP used by Caddy with no violations, through the full user journey in Chromium (`web/e2e/live-check.mjs`, 30/30).

**Not verified (no registry, DNS, certificate authority or Supabase access in the sandbox):**
- The Caddy `HEALTHCHECK` and `deploy/restore.sh` themselves (they need Docker).
- `docker build` of any image and `docker compose up` of the production stack.
- The Caddyfile (Caddy was not available to run `caddy validate`), automatic HTTPS and HSTS in a real browser.
- `prisma migrate deploy` inside the `tools` image (the sandbox applied the same migration SQL with a local runner instead).
- Real Supabase: bucket privacy checks, uploads and downloads (the Supabase code paths are covered by unit tests with a fake client only).
- Production-mode boot (`NODE_ENV=production`), which requires the real Supabase values.
- Any behaviour under real network latency, several users at once, or an actual hosting provider.

If a step fails in your environment, the error message from the API names the failing setting (configuration is validated at boot and fails closed).
