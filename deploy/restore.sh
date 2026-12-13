#!/usr/bin/env bash
# Restore a dump made by deploy/backup.sh into the running production database container.
# DESTRUCTIVE: replaces the current contents of the "trustvault" database. Usage: ./deploy/restore.sh <dump-file> [--yes]
set -euo pipefail
dump="${1:?usage: deploy/restore.sh <dump-file> [--yes]}"
[ -f "$dump" ] || { echo "no such file: $dump" >&2; exit 1; }
if [ "${2:-}" != "--yes" ]; then
  read -r -p "This REPLACES the production database with $dump. Type 'restore' to continue: " answer
  [ "$answer" = "restore" ] || { echo "aborted"; exit 1; }
fi
compose=(docker compose --env-file .env.production -f docker-compose.prod.yml)
# Stop the API so nothing writes during the restore; the database stays up.
"${compose[@]}" stop api web || true
"${compose[@]}" up -d --wait db
# Restore as the owner role so tables keep the right owner; --clean drops and recreates objects.
"${compose[@]}" exec -T db pg_restore -U postgres -d trustvault --clean --if-exists --no-owner --role=trustvault_owner < "$dump"
# Re-apply migrations (idempotent) so grants for the restricted app role are in place, then restart.
"${compose[@]}" up -d
echo "restored from $dump. Now run the audit verification (DEPLOYMENT.md section 8) to compare the chain with the anchors."
