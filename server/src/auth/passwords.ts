import { randomBytes } from "node:crypto";
import argon2 from "argon2";
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "./config.js";

// Approved design: Argon2id, 19 MiB of memory, 2 iterations, 1 lane.
// The salt is 16 random bytes generated per hash. Parameters are stored inside the hash string.
export const ARGON2_PARAMS = {
  type: argon2.argon2id,
  memoryCost: 19_456, // KiB
  timeCost: 2,
  parallelism: 1,
} as const;

// NFKC makes visually identical passwords (composed or decomposed accents) hash the same.
export const normalizePassword = (password: string): string => password.normalize("NFKC");

// Length in characters (code points), not UTF-16 units, so emoji count as one.
export const passwordLength = (password: string): number => [...normalizePassword(password)].length;

export const isAcceptablePasswordLength = (password: string): boolean => {
  const length = passwordLength(password);
  return length >= PASSWORD_MIN_LENGTH && length <= PASSWORD_MAX_LENGTH;
};

// An object, so tests can observe calls.
export const passwordHasher = {
  hash: (password: string): Promise<string> => argon2.hash(normalizePassword(password), ARGON2_PARAMS),

  async verify(hash: string, password: string): Promise<boolean> {
    try {
      return await argon2.verify(hash, normalizePassword(password));
    } catch {
      return false; // a malformed stored hash must mean "no", never a crash that skips the check
    }
  },
};

// A real hash of a random password. Unknown emails are verified against it, so
// "no such user" costs the same time as "wrong password".
let dummyHash: Promise<string> | undefined;
export const getDummyPasswordHash = (): Promise<string> =>
  (dummyHash ??= argon2.hash(randomBytes(32).toString("base64"), ARGON2_PARAMS));
