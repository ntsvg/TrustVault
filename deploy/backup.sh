#!/usr/bin/env bash
# Logical backup of the TrustVault database (run on the Docker host). Documents live in Supabase Storage and are NOT in this dump.
set -euo pipefail
out="${1:-trustvault-$(date -u +%Y%m%dT%H%M%SZ).dump}"
umask 077
docker compose --env-file .env.production -f docker-compose.prod.yml exec -T db \
  pg_dump -U postgres -d trustvault --format=custom > "$out"
echo "wrote $out ($(wc -c < "$out") bytes). Copy it off this machine and test a restore."
