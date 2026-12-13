import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

// 32 random bytes = 256 bits, written as 43 URL-safe characters.
export const generateSessionToken = (): string => randomBytes(32).toString("base64url");

export const isWellFormedToken = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value);

// Only this hash is stored. The token is random, so a fast hash is safe;
// slow password hashing would only slow every request down.
export const hashSessionToken = (token: string): string => createHash("sha256").update(token).digest("hex");

// CSRF token = HMAC(server secret, session token). It is unique per session, cannot
// be computed without the secret, and reveals nothing about the session token.
export const csrfTokenFor = (secret: Buffer, sessionToken: string): string =>
  createHmac("sha256", secret).update(`csrf-v1:${sessionToken}`).digest("base64url");

export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
