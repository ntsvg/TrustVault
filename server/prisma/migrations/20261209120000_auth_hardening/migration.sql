-- Module 2 (authentication). Defence in depth: the database also refuses
-- what the application must never do.

-- Speeds up purging expired sessions. Matches @@index([expiresAt]) in schema.prisma.
CREATE INDEX "sessions_expiresAt_idx" ON "sessions"("expiresAt");

-- A session can never be created with a lifetime longer than the 8-hour absolute
-- limit, even if application code has a bug. Keep in step with ABSOLUTE_TIMEOUT_MS.
ALTER TABLE "sessions"
  ADD CONSTRAINT sessions_max_lifetime CHECK ("expiresAt" <= "createdAt" + interval '8 hours');

-- Only an Argon2id PHC string can be stored as a password hash, so a plaintext
-- password (or a hash from a weaker algorithm) is rejected by PostgreSQL itself.
ALTER TABLE "users"
  ADD CONSTRAINT users_password_hash_argon2id CHECK (
    "passwordHash" ~ '^\$argon2id\$v=19\$m=[0-9]+,t=[0-9]+,p=[0-9]+\$[A-Za-z0-9+/]+\$[A-Za-z0-9+/]+$'
  );
