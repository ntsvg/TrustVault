// Every tunable security number for authentication lives here.

export const SESSION_COOKIE = "__Host-tv_session";
export const CSRF_HEADER = "x-csrf-token";

// Sessions end after 30 minutes without use, and never last longer than 8 hours.
// The database also enforces the 8-hour limit (migration auth_hardening).
export const IDLE_TIMEOUT_MS = 30 * 60 * 1000;
export const ABSOLUTE_TIMEOUT_MS = 8 * 60 * 60 * 1000;
// lastSeenAt is refreshed at most this often, so a busy session is not a database write per request.
export const TOUCH_INTERVAL_MS = 60 * 1000;

export const PASSWORD_MIN_LENGTH = 15;
export const PASSWORD_MAX_LENGTH = 128;

// Per source IP, all attempts; per account, attempts since the last success.
export const AUTH_LIMITS = {
  loginPerIp: { max: 20, windowMs: 15 * 60 * 1000 },
  loginPerAccount: { max: 10, windowMs: 15 * 60 * 1000 },
  registerPerIp: { max: 10, windowMs: 60 * 60 * 1000 },
} as const;

export const SESSION_PURGE_INTERVAL_MS = 10 * 60 * 1000;
