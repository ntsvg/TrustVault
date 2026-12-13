import { describe, expect, it } from "vitest";
import { validateEmail, validateName, validatePassword, validateUploadFile } from "../src/lib/validation";

describe("client-side validation (quick feedback only; the server repeats every rule)", () => {
  it("email", () => {
    expect(validateEmail("")).toMatch(/required/);
    expect(validateEmail("nope")).toMatch(/valid/);
    expect(validateEmail("a@b")).toMatch(/valid/);
    expect(validateEmail("  Alice@Example.com ")).toBeNull();
  });
  it("name", () => {
    expect(validateName("   ")).toMatch(/required/);
    expect(validateName("x".repeat(81))).toMatch(/80/);
    expect(validateName("bad\u0000name")).toMatch(/invalid/);
    expect(validateName("bad‮name")).toMatch(/invalid/);
    expect(validateName("Ada Lovelace")).toBeNull();
  });
  it("password length counts characters like the server (15 to 128)", () => {
    expect(validatePassword("short", "a@b.co")).toMatch(/15 to 128/);
    expect(validatePassword("x".repeat(15), "a@b.co")).toBeNull();
    expect(validatePassword("x".repeat(129), "a@b.co")).toMatch(/15 to 128/);
    expect(validatePassword("😀".repeat(15), "a@b.co")).toBeNull(); // 15 characters, more bytes
    expect(validatePassword("alice@example.co.uk", "Alice@Example.co.uk")).toMatch(/email/);
  });
  it("upload file: type and size", () => {
    const file = (type: string, size: number) => new File([new Uint8Array(Math.min(size, 10))], "f", { type }) as File & { size: number };
    const big = new File([new Uint8Array(1)], "big.pdf", { type: "application/pdf" });
    Object.defineProperty(big, "size", { value: 10 * 1024 * 1024 + 1 });
    expect(validateUploadFile(big)).toMatch(/10 MB/);
    expect(validateUploadFile(file("text/html", 5))).toMatch(/PDF, PNG and JPEG/);
    expect(validateUploadFile(new File([], "e.pdf", { type: "application/pdf" }))).toMatch(/empty/);
    for (const type of ["application/pdf", "image/png", "image/jpeg"]) expect(validateUploadFile(file(type, 5))).toBeNull();
  });
});
