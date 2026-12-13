# Security status

A guarantee is listed as enforced only if a test in this repository exercises it.

## Status of G1 to G5

Details, tests and limits: [MODULE-3.md](MODULE-3.md). All rows below were exercised by executed tests.

| Requirement | Status after Module 3 |
| --- | --- |
| G1 server-side authorization | **Enforced.** One pure decision function; identity only from the session; 404 for no relationship, 403 for missing right; identical 404 for real and non-existent ids |
| G2 immediate revocation | **Enforced for every response not yet authorized.** Row locks in a fixed order, recheck after locking and again after slow work. Bytes already delivered, and responses whose final check has already committed, cannot be recalled |
| G3 View is not Download | **Enforced.** VIEW only ever returns server-rendered, watermarked PNGs; the original needs DOWNLOAD or ownership |
| G4 owner or delegated admin manages | **Enforced.** Owner appoints admins; owner and delegated admins share, revoke, delete; admins see no content; no self-grants (application and database) |
| G5 tamper-evident audit | **Enforced and tested**: HMAC chain, one entry per action, four outcomes, verification, external anchors. Tamper-**evident**, not tamper-proof; limits in MODULE-3.md |

## Authentication, enforced and tested (Module 2)
- Passwords: Argon2id (19 MiB, 2 iterations, 1 lane), 15 to 128 characters, NFKC-normalised.
  PostgreSQL itself rejects any value that is not an Argon2id hash.
- Sessions: 32 random bytes in a `__Host-` cookie (HttpOnly, Secure, SameSite=Lax). Only the
  SHA-256 is stored. A new token is issued at every login. Idle timeout 30 minutes, absolute
  8 hours (also a database CHECK).
- CSRF: exact `Origin` check on every state-changing request, plus an HMAC token on every
  authenticated one.
- Login: identical error for unknown email, wrong password and disabled account; a full Argon2id
  verification runs in every case; limits of 10 attempts per account and 20 per IP per 15 minutes.
- Identity is never read from a body, query string or header; unknown body fields are rejected.
- The server refuses to start unless its database connection is in UTC (see below).

## Limits of the authentication module
- Registration, login (success and failure), logout and logout-all are audited in the same
  transaction as the action (Module 3).
- **Rate limits are in memory.** They reset on restart and are not shared between server instances.
  A distributed attacker using many addresses is limited per account (10 per 15 minutes) but can
  still lock a known account out for 15 minutes.
- **`TRUST_PROXY` must match your hosting.** Too low and every user shares the proxy's address;
  too high and a client can forge `X-Forwarded-For` to dodge the per-IP limit.
- **Registration reveals whether an email is taken** (409). Accepted, as the share-by-email feature
  reveals it anyway.
- **No email verification, password reset, MFA or breached-password list.**
- **No cap on concurrent sessions per user.**
- **Argon2id runs on a small thread pool** (4 threads by default). Registration is limited to 10 per
  hour per IP so it cannot be used to exhaust it.
- **A time zone trap.** Prisma's PostgreSQL adapter discards the time zone offset when reading
  `timestamptz`, which is only correct in a UTC session. Found by the session-expiry tests on a
  database set to Asia/Calcutta: sessions then looked 5.5 hours younger than they were. A migration
  sets the database default to UTC and the server refuses to start otherwise.

## What the database cannot do
- The trigger checks that hashes **link**, not that they are correct HMACs. A stolen
  runtime credential could append a well-linked false entry. Verification
  detects it because the attacker lacks the HMAC key.
- The owner role or a superuser can disable triggers and rewrite rows. The HMAC chain
  and external anchors make that detectable; they do not prevent it.

## External anchors and verification (Module 3)
- An anchor is `{seq, hash, keyId, anchoredAt, sig}`, signed with the audit key and written once.
- Stores: memory (tests), a directory (`file`), a private Supabase bucket. Production refuses memory.
- Verification requires each anchored entry to exist with the anchored hash, and every anchoring recorded
  in the chain to still exist in the store. A consistent rewrite by someone holding the key and database
  access passes the chain check but fails the anchor check (tested).
- Limits: entries after the newest anchor can still be removed undetected by such an attacker; the store is
  only independent if its credentials are.

## Authorization (Module 3)
Creating a view session and every page request recheck the login session, user status, document status and
current permission inside a locking transaction, then recheck after rendering. A view session grants nothing
by itself. Files stay in private storage and are streamed by Express; no public or signed URLs exist anywhere
in the code (the storage interface has no method that could create one).

## Known limitation: no email verification
This version does not verify that a person controls the address they register.

- **Risk:** someone can register another person's address first. A document later
  shared with that address goes to the impostor.
- **Until verification exists:** use only with accounts you trust, and confirm with
  the recipient that they have registered before sharing.
- **Fix:** send a single-use, expiring link and block receiving shares until it is used.
- The share screen of the frontend must show this warning.

## Also not covered
Malware scanning of downloads, per-user storage quotas, MFA, password reset, application-level file encryption, and shared
rate limiting across several server instances.
