# Module 5 integrated with the redesigned Module 4

Source of truth: `trustvault-redesign.zip` (redesigned frontend). Compared with the older `trustvault-module-5.zip`:
`server/`, `deploy/`, `Dockerfile`, both compose files, `docker/` and `.env*.example` were already identical, so they were kept.
The only differences were the redesigned `web/` sources, `web/tests/auth-pages.test.tsx`, `web/e2e/live-check.mjs`
and `docs/UI-REDESIGN.md`. Nothing in the redesigned frontend was replaced.

## Added in this integration
- `deploy/restore.sh`: confirmed, destructive restore of a `backup.sh` dump (stops api/web, restores as the owner role, restarts).
- `deploy/check-env.mjs`: checks `.env.production` against the API's own boot rules before you deploy. Prints names, never values.
- Caddy `HEALTHCHECK` in the `web` image stage of the `Dockerfile`.
- `DEPLOYMENT.md` updated (check-env step, restore, verified/not-verified lists).

## Executed results (2026-12-13, authoring sandbox)
| Check | Result |
| --- | --- |
| Typecheck (server + web) | clean |
| Server tests (23 files) | 286/286 |
| Web tests (5 files) | 63/63 |
| Production build | OK; web JS 346 kB (105 kB gzip), identical file hashes to the earlier tested build |
| Live browser run, production build under the production CSP, real backend + PostgreSQL | 30/30, no console errors |
| Served bundle contains the redesigned UI | yes (login screenshot reviewed; strings from landing, top bar, sharing and admin panels present) |
| DB role limits on a freshly migrated database | app role cannot DROP/ALTER/CREATE, cannot UPDATE/DELETE/TRUNCATE audit_entry, cannot DELETE users |
| Dump then restore on a scratch database | row restored, owner kept, role limits intact |
| `docker compose config -q` for prod | passes; only `web` publishes 80/443 |
| `check-env.mjs` | rejects the example, a publishable key, identical buckets; accepts a well-formed file |
| `NODE_ENV=production` boot | refuses dev settings; refuses to start when the storage bucket is unreachable |
| `npm audit` | 0 vulnerabilities (at `npm ci`) |

## Still needs you (not verified here)
1. A real Supabase project: two PRIVATE buckets, a secret key (`sb_secret_...`), ideally anchors in a second project. Then `npm run smoke:supabase -w server`.
2. A VPS with Docker, ports 80/443 open, and a domain whose A/AAAA record points at it (needed for Caddy's certificate).
3. `.env.production` filled in with new random secrets (never reuse the development `.env`), then `node deploy/check-env.mjs .env.production`.
4. `docker compose ... up -d --build` and a first run of the image builds, which were never executed here.
5. First global admin via `admin-cli promote`, scheduled `backup.sh`, scheduled audit verification, off-host backup copies.
6. Test a restore with `restore.sh` on a spare host before you rely on it.
