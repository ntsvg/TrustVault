#!/usr/bin/env bash
# Runs once, when the database volume is first created.
# Creates the two roles TrustVault relies on, plus the dev and test databases.
set -eo pipefail
# No "set -u": Docker may source this file into its own shell instead of executing it.
: "${OWNER_DB_PASSWORD:?}" "${APP_DB_PASSWORD:?}"

psql -v ON_ERROR_STOP=1 \
  --username "${POSTGRES_USER:-postgres}" --dbname postgres \
  -v owner_pw="$OWNER_DB_PASSWORD" -v app_pw="$APP_DB_PASSWORD" <<'SQL'
-- Owns the tables and runs migrations. CREATEDB is only for `prisma migrate dev` shadow databases.
CREATE ROLE trustvault_owner LOGIN CREATEDB PASSWORD :'owner_pw';
-- What the Express server connects as. Gets only the grants written in the migrations.
CREATE ROLE trustvault_app LOGIN PASSWORD :'app_pw';

CREATE DATABASE trustvault OWNER trustvault_owner;
CREATE DATABASE trustvault_test OWNER trustvault_owner;

REVOKE ALL ON DATABASE trustvault, trustvault_test FROM PUBLIC;
GRANT CONNECT ON DATABASE trustvault, trustvault_test TO trustvault_app;
SQL
