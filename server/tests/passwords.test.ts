import { describe, expect, it } from "vitest";
import {
  ARGON2_PARAMS,
  getDummyPasswordHash,
  isAcceptablePasswordLength,
  passwordHasher,
} from "../src/auth/passwords.js";

describe("password hashing", () => {
  it("produces Argon2id with 19 MiB, 2 iterations, 1 lane", async () => {
    expect(ARGON2_PARAMS).toMatchObject({ memoryCost: 19456, timeCost: 2, parallelism: 1 });
    const hash = await passwordHasher.hash("a long enough password");
    expect(hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(hash).not.toContain("a long enough password");
  });

  it("uses a different random salt every time", async () => {
    const [a, b] = await Promise.all([passwordHasher.hash("same password, twice"), passwordHasher.hash("same password, twice")]);
    expect(a).not.toBe(b);
  });

  it("verifies the right password and rejects others", async () => {
    const hash = await passwordHasher.hash("the right password");
    expect(await passwordHasher.verify(hash, "the right password")).toBe(true);
    expect(await passwordHasher.verify(hash, "the wrong password")).toBe(false);
  });

  it("treats a malformed stored hash as a failed check, not a crash", async () => {
    expect(await passwordHasher.verify("not-a-hash", "anything")).toBe(false);
    expect(await passwordHasher.verify("", "anything")).toBe(false);
  });

  it("treats composed and decomposed characters as the same password (NFKC)", async () => {
    const hash = await passwordHasher.hash("café café café café");
    expect(await passwordHasher.verify(hash, "café café café café")).toBe(true);
  });

  it("has a dummy hash with the same cost parameters that no guess matches", async () => {
    const dummy = await getDummyPasswordHash();
    expect(dummy).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(await getDummyPasswordHash()).toBe(dummy); // created once
    expect(await passwordHasher.verify(dummy, "password123456789")).toBe(false);
  });
});

describe("password length rule (15 to 128 characters)", () => {
  it.each([
    [14, false],
    [15, true],
    [128, true],
    [129, false],
  ])("%i characters -> %s", (length, accepted) => {
    expect(isAcceptablePasswordLength("a".repeat(length))).toBe(accepted);
  });

  it("counts an emoji as one character", () => {
    expect(isAcceptablePasswordLength("\u{1F600}".repeat(15))).toBe(true);
    expect(isAcceptablePasswordLength("\u{1F600}".repeat(14))).toBe(false);
  });
});
