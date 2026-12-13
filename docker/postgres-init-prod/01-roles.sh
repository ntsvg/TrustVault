#!/usr/bin/env bash
# Production first-run setup: the two roles and ONE database (no test database).
set -eo pipefail
: "${OWNER_DB_PASSWORD:?}" "${APP_DB_PASSWORD:?}"
psql -v ON_ERROR_STOP=1 --username "${POSTGRES_USER:-postgres}" --dbname postgres \
  -v owner_pw="$OWNER_DB_PASSWORD" -v app_pw="$APP_DB_PASSWORD" <<'SQL'
-- Owns the tables and runs migrations. Not used by the running server.
CREATE ROLE trustvault_owner LOGIN PASSWORD :'owner_pw';
-- What the API connects as: only the grants written in the migrations (no DDL, no audit UPDATE/DELETE/TRUNCATE).
CREATE ROLE trustvault_app LOGIN PASSWORD :'app_pw';
CREATE DATABASE trustvault OWNER trustvault_owner;
REVOKE ALL ON DATABASE trustvault FROM PUBLIC;
GRANT CONNECT ON DATABASE trustvault TO trustvault_app;
SQL
