import { z } from "zod";
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "./config.js";
import { isAcceptablePasswordLength } from "./passwords.js";

// strictObject: any field we did not define (id, userId, role, status ...) is rejected,
// so a client cannot smuggle in a value we never meant to accept.

const email = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .pipe(z.email({ error: "Enter a valid email address" }));

// Rejects control characters and the bidirectional overrides used for spoofing.
const displayName = z
  .string()
  .trim()
  .min(1, "Name is required")
  .max(80, "Name must be at most 80 characters")
  .refine((value) => !/[\p{Cc}‪-‮⁦-⁩]/u.test(value), "Name contains invalid characters");

export const registerSchema = z
  .strictObject({
    email,
    displayName,
    password: z
      .string()
      .refine(isAcceptablePasswordLength, `Password must be ${PASSWORD_MIN_LENGTH} to ${PASSWORD_MAX_LENGTH} characters`),
  })
  .refine((value) => value.password.toLowerCase() !== value.email, {
    path: ["password"],
    message: "Password must not be your email address",
  });

// Login only bounds the size (so a huge string never reaches Argon2).
// It does not repeat the registration rules, so nothing is revealed about which accounts exist.
export const loginSchema = z.strictObject({
  email,
  password: z.string().min(1).max(PASSWORD_MAX_LENGTH * 4),
});
