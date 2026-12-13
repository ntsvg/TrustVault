-- Module 3: core backend (documents, sharing, audit anchors).

-- A new audited action. (A new enum value cannot be used in the same transaction that adds it;
-- nothing in this migration uses it.)
ALTER TYPE "AuditAction" ADD VALUE 'AUDIT_ANCHORED';

-- Indexes for the purge sweep and for expiring view sessions.
CREATE INDEX "documents_status_purgedAt_idx" ON "documents"("status", "purgedAt");
CREATE INDEX "view_sessions_expiresAt_idx" ON "view_sessions"("expiresAt");

ALTER TABLE "documents"
  ADD CONSTRAINT documents_name CHECK (length(btrim("originalName")) BETWEEN 1 AND 255);
ALTER TABLE "view_sessions"
  ADD CONSTRAINT view_sessions_expiry CHECK ("expiresAt" > "createdAt");

-- ---------------------------------------------------------------------------
-- Defence in depth for G4. The application already enforces these rules; the
-- database refuses to store a violating row even if a future code path forgets.
-- ---------------------------------------------------------------------------

-- The owner already has full access, so a permission row for the owner is meaningless
-- and would only blur "who can do what".
CREATE FUNCTION permissions_not_for_owner() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public."documents" d WHERE d."id" = NEW."documentId" AND d."ownerId" = NEW."userId") THEN
    RAISE EXCEPTION 'the owner cannot be given a permission on their own document'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER permissions_not_for_owner
  BEFORE INSERT OR UPDATE OF "userId", "documentId" ON "permissions"
  FOR EACH ROW EXECUTE FUNCTION permissions_not_for_owner();

-- A delegated admin must hold the global ADMIN role and cannot be the owner.
-- (The role is re-checked on every request too, so demotion takes effect at once.)
CREATE FUNCTION document_admins_valid() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public."users" u WHERE u."id" = NEW."adminId" AND u."role" = 'ADMIN') THEN
    RAISE EXCEPTION 'only a user with role ADMIN can be a document admin'
      USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM public."documents" d WHERE d."id" = NEW."documentId" AND d."ownerId" = NEW."adminId") THEN
    RAISE EXCEPTION 'the owner cannot be appointed admin of their own document'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER document_admins_valid
  BEFORE INSERT ON "document_admins"
  FOR EACH ROW EXECUTE FUNCTION document_admins_valid();
