# Module 2: authentication and sessions

## Request flow

```
Browser                          Express                                  PostgreSQL
  |  POST /login {email,pw}        |                                        |
  |------------------------------->| 1 Origin == APP_ORIGIN?   (403 if not) |
  |                                | 2 validate body (strict)  (400)        |
  |                                | 3 rate limit IP, account  (429)        |
  |                                | 4 find user, Argon2id verify (always)  |
  |                                | 5 new random token; INSERT sha256(tok) |-->
  |<-------------------------------| Set-Cookie __Host-tv_session=token     |
  |  {user, csrfToken}             |                                        |
  |  POST /logout + cookie +       | 1 Origin check                         |
  |     X-CSRF-Token               | 2 requireAuth: hash cookie, look up,   |-->
  |------------------------------->|   check idle/absolute/status           |
  |                                | 3 CSRF header == HMAC(secret, token)   |
  |                                | 4 DELETE session                       |-->
```

## Decisions and how to explain them

**Why server-side sessions, not JWTs?** A session row can be deleted, so logout and revocation
take effect on the next request. A JWT stays valid until it expires.

**Why store only a hash of the token?** If the database leaks, the attacker holds hashes they cannot
turn back into cookies. SHA-256 (not Argon2) is right here because the token already has 256 bits of
randomness; slow hashing would only slow every request.

**Why `__Host-`?** The browser refuses the cookie unless it is Secure, has `Path=/` and no `Domain`,
so a sibling subdomain cannot plant or overwrite it.

**Why two CSRF layers?** `SameSite=Lax` already blocks most cross-site POSTs. The Origin check closes
the remaining gaps and also protects login. The HMAC token proves the request came from a page that
could read our API, which a cross-site page cannot do (there is no CORS).
The token is `HMAC-SHA256(CSRF_SECRET, sessionToken)`: unique per session, not guessable, and it
reveals nothing about the session token.

**Why does `requireAuth` also check CSRF?** So a new route cannot forget it. Any signed-in POST is
protected by default.

**Why a dummy hash for unknown emails?** Otherwise "no such user" returns in about 1 ms and "wrong
password" in about 40 ms, which lets an attacker list registered emails.

**Why a fresh token at login and deleting the old one?** Prevents session fixation.

**Why is last-seen refreshed at most once a minute?** To avoid a database write per request.
The cost is that a session can expire up to a minute earlier than 30 idle minutes, never later.

**Why is the 8-hour limit also a database CHECK?** A bug in application code still cannot create a
long-lived session.

**Why catch the unique violation instead of checking the email first?** Checking first has a race:
two simultaneous registrations both pass the check. The unique index is the real guard.

## Files

| File | Role |
| --- | --- |
| `auth/config.ts` | Every timeout, limit and name |
| `auth/passwords.ts` | Argon2id, normalisation, dummy hash |
| `auth/tokens.ts` | Token generation, hashing, CSRF token, constant-time compare |
| `auth/sessionService.ts` | Create, authenticate, revoke, purge |
| `auth/middleware.ts` | `requireAuth` (session + CSRF) |
| `auth/routes.ts` | The five endpoints |
| `auth/rateLimiter.ts` | In-memory fixed-window limiter |
| `auth/schemas.ts`, `middleware/validate.ts` | Strict input validation |
| `middleware/sameOrigin.ts` | Origin check |
| `middleware/errors.ts` | `HttpError`, generic error responses |
| `db/assertUtc.ts` | Startup check |

Migrations added: `auth_hardening` (session lifetime CHECK, Argon2id-only hash CHECK, expiry index)
and `database_utc` (database default time zone).

## Tests

All tests run against real PostgreSQL as the restricted role. The full suite has **174** tests:
**140** written for Module 2 (the first table) and **34** from Module 1 (the second), which still pass.
One Module 1 file was edited: `app.test.ts` now sends an Origin header, and `database.test.ts`
uses an Argon2id-shaped placeholder hash.

| Module 2 file | Tests | Covers |
| --- | --- | --- |
| `registration.test.ts` | 28 | Success, hashing, duplicates and races, validation, injected fields, rate limit, origin |
| `login.test.ts` | 18 | Success, cookie flags, token hashing, rotation, invalid credentials, dummy verification |
| `session.test.ts` | 18 | `/me`, identity source, unauthorized, idle and absolute expiry, disabled user, purge |
| `logout.test.ts` | 8 | Logout, logout-all, isolation between users |
| `csrf.test.ts` | 20 | Origin variants, missing, wrong and cross-session tokens |
| `rateLimit.test.ts` | 8 | Per account, per IP, reset, window expiry, proxy header handling |
| `rateLimiter.test.ts` | 7 | The limiter itself, with a fake clock |
| `passwords.test.ts` | 11 | Parameters, salts, normalisation, length rule |
| `errors.test.ts` | 10 | Generic errors, security headers, no secrets in responses |
| `authSchema.test.ts` | 9 | Database refuses plaintext hashes and long sessions |
| `timezone.test.ts` | 3 | UTC requirement |
| **Module 2 subtotal** | **140** | |

| Module 1 file | Tests | Covers |
| --- | --- | --- |
| `database.test.ts` | 21 | Append-only audit log, least privilege, constraints, row locks |
| `env.test.ts` | 9 | Configuration validation |
| `app.test.ts` | 4 | Health, headers, errors, runtime role check |
| **Module 1 subtotal** | **34** | |

Total: 140 + 34 = 174.
