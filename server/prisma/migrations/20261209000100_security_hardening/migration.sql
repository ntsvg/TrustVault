-- Security rules Prisma cannot express. Requires the role "trustvault_app" to exist.

-- ---------------------------------------------------------------------------
-- 1. Data integrity checks
-- ---------------------------------------------------------------------------
ALTER TABLE "users"
  ADD CONSTRAINT users_email_normalised CHECK ("email" = lower(btrim("email")) AND length("email") BETWEEN 3 AND 254),
  ADD CONSTRAINT users_display_name CHECK (length(btrim("displayName")) BETWEEN 1 AND 80);

ALTER TABLE "sessions"
  ADD CONSTRAINT sessions_token_hash CHECK ("tokenHash" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT sessions_expiry CHECK ("expiresAt" > "createdAt");

ALTER TABLE "documents"
  ADD CONSTRAINT documents_size CHECK ("sizeBytes" BETWEEN 1 AND 10485760),
  ADD CONSTRAINT documents_pages CHECK ("pageCount" BETWEEN 1 AND 50),
  ADD CONSTRAINT documents_type CHECK ("mimeType" IN ('application/pdf', 'image/png', 'image/jpeg')),
  ADD CONSTRAINT documents_sha256 CHECK ("sha256" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT documents_deleted CHECK (("status" = 'DELETED') = ("deletedAt" IS NOT NULL)),
  ADD CONSTRAINT documents_purged CHECK ("purgedAt" IS NULL OR "deletedAt" IS NOT NULL);

-- Nobody can grant a permission to themselves (stops a document admin self-sharing).
ALTER TABLE "permissions"
  ADD CONSTRAINT permissions_no_self_grant CHECK ("userId" <> "grantedById");

ALTER TABLE "audit_entry"
  ADD CONSTRAINT audit_entry_seq CHECK ("seq" > 0),
  ADD CONSTRAINT audit_entry_prev_hash CHECK ("prevHash" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT audit_entry_hash CHECK ("hash" ~ '^[0-9a-f]{64}$');

ALTER TABLE "audit_head"
  ADD CONSTRAINT audit_head_single_row CHECK ("id" = 1),
  ADD CONSTRAINT audit_head_seq CHECK ("seq" >= 0),
  ADD CONSTRAINT audit_head_hash CHECK ("hash" ~ '^[0-9a-f]{64}$');

-- Genesis: the first entry must link to 64 zeros.
INSERT INTO "audit_head" ("id", "seq", "hash") VALUES (1, 0, repeat('0', 64));

-- ---------------------------------------------------------------------------
-- 2. Append-only audit log
-- ---------------------------------------------------------------------------
CREATE FUNCTION audit_entry_reject_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_entry is append-only (% rejected)', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE TRIGGER audit_entry_no_update_delete
  BEFORE UPDATE OR DELETE ON "audit_entry"
  FOR EACH ROW EXECUTE FUNCTION audit_entry_reject_change();

CREATE TRIGGER audit_entry_no_truncate
  BEFORE TRUNCATE ON "audit_entry"
  FOR EACH STATEMENT EXECUTE FUNCTION audit_entry_reject_change();

-- Every insert must continue the chain, and only this function moves the head.
-- SECURITY DEFINER: it runs with the owner's rights, so the app role needs no
-- right to write "seq" or "hash" and therefore cannot rewind the chain.
-- It checks linkage only. Verifying the HMAC itself is the application's job.
CREATE FUNCTION audit_entry_advance_head() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  UPDATE public."audit_head"
     SET "seq" = NEW."seq", "hash" = NEW."hash"
   WHERE "id" = 1 AND "seq" = NEW."seq" - 1 AND "hash" = NEW."prevHash";
  IF NOT FOUND THEN
    RAISE EXCEPTION 'audit entry % does not continue the chain', NEW."seq"
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION audit_entry_advance_head() FROM PUBLIC;

CREATE TRIGGER audit_entry_chain
  AFTER INSERT ON "audit_entry"
  FOR EACH ROW EXECUTE FUNCTION audit_entry_advance_head();

-- ---------------------------------------------------------------------------
-- Accounts always start as USER. Promotion is a separate UPDATE by the owner role.
-- ---------------------------------------------------------------------------
CREATE FUNCTION users_start_unprivileged() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."role"::text <> 'USER' THEN
    RAISE EXCEPTION 'new accounts must have role USER'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER users_start_unprivileged
  BEFORE INSERT ON "users"
  FOR EACH ROW EXECUTE FUNCTION users_start_unprivileged();

-- ---------------------------------------------------------------------------
-- 3. Least privilege for the runtime role
-- A new table gets no access until a migration grants it.
-- SELECT ... FOR SHARE / FOR UPDATE needs UPDATE on at least one column.
-- ---------------------------------------------------------------------------
GRANT USAGE ON SCHEMA public TO trustvault_app;

-- The server can neither create nor promote an admin: "role" is not updatable here,
-- and the trigger below forces every new account to start as USER. (A column-level
-- INSERT grant would not work: Prisma always sends "role" when inserting.)
GRANT SELECT, INSERT ON "users" TO trustvault_app;
GRANT UPDATE ("displayName", "passwordHash", "status") ON "users" TO trustvault_app;

GRANT SELECT, INSERT, DELETE ON "sessions" TO trustvault_app;
GRANT UPDATE ("lastSeenAt") ON "sessions" TO trustvault_app;

-- Owner, storage key and checksum cannot be changed after upload.
GRANT SELECT, INSERT ON "documents" TO trustvault_app;
GRANT UPDATE ("status", "deletedAt", "purgedAt") ON "documents" TO trustvault_app;

GRANT SELECT, INSERT ON "permissions" TO trustvault_app;
GRANT UPDATE ("level", "grantedById", "grantedAt", "revokedAt") ON "permissions" TO trustvault_app;

GRANT SELECT, INSERT ON "document_admins" TO trustvault_app;
GRANT UPDATE ("createdAt", "revokedAt") ON "document_admins" TO trustvault_app;

GRANT SELECT, INSERT, DELETE ON "view_sessions" TO trustvault_app;

GRANT SELECT, INSERT ON "audit_entry" TO trustvault_app;
-- UPDATE on "id" only allows locking the row; the CHECK pins id to 1.
GRANT SELECT ON "audit_head" TO trustvault_app;
GRANT UPDATE ("id") ON "audit_head" TO trustvault_app;

-- ---------------------------------------------------------------------------
-- 4. Supabase: remove its API roles so tables are unreachable around Express.
-- Does nothing on a plain PostgreSQL server, where these roles do not exist.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  api_role text;
BEGIN
  FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
      EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %I', api_role);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM %I', api_role);
    END IF;
  END LOOP;
END;
$$;
