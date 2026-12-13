import { parseCookie } from "cookie";
import type { Request, Response } from "express";
import { ABSOLUTE_TIMEOUT_MS, SESSION_COOKIE } from "./config.js";
import { isWellFormedToken } from "./tokens.js";

// "__Host-" makes browsers require Secure, Path=/ and no Domain, so the cookie
// cannot be set by a sibling subdomain or overwritten over plain HTTP.
const attributes = { httpOnly: true, secure: true, sameSite: "lax", path: "/" } as const;

export const setSessionCookie = (res: Response, token: string): void => {
  res.cookie(SESSION_COOKIE, token, { ...attributes, maxAge: ABSOLUTE_TIMEOUT_MS });
};

export const clearSessionCookie = (res: Response): void => {
  res.clearCookie(SESSION_COOKIE, attributes);
};

// Returns a token only if the cookie has exactly the shape we issue.
export function readSessionToken(req: Request): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  const value = parseCookie(header)[SESSION_COOKIE];
  return isWellFormedToken(value) ? value : undefined;
}
