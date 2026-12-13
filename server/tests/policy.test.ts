// The pure authorization function, exhaustively. No database.
import { describe, expect, it } from "vitest";
import { decide, type AccessFacts, type Capability } from "../src/policy/decide.js";

const CAPS: Capability[] = ["metadata", "view", "download", "manage", "appoint"];
const doc = { ownerId: "owner" };
const facts = (over: Partial<AccessFacts> & { actor?: AccessFacts["actor"] }): AccessFacts => ({
  document: doc, actor: { id: "u", role: "USER" }, hasActiveDelegation: false, level: null, ...over,
});
const allowed = (f: AccessFacts) => CAPS.filter((c) => decide(f, c).allowed);

describe("decide()", () => {
  it("owner can do everything", () => {
    expect(allowed(facts({ actor: { id: "owner", role: "USER" } }))).toEqual(CAPS);
  });
  it("shared VIEW: metadata + view only", () => {
    expect(allowed(facts({ level: "VIEW" }))).toEqual(["metadata", "view"]);
  });
  it("shared DOWNLOAD: metadata + view + download, never manage", () => {
    expect(allowed(facts({ level: "DOWNLOAD" }))).toEqual(["metadata", "view", "download"]);
  });
  it("delegated admin: metadata + manage, but NOT view/download/appoint", () => {
    expect(allowed(facts({ actor: { id: "u", role: "ADMIN" }, hasActiveDelegation: true }))).toEqual(["metadata", "manage"]);
  });
  it("a global ADMIN without delegation has no access at all (404)", () => {
    const f = facts({ actor: { id: "u", role: "ADMIN" } });
    expect(allowed(f)).toEqual([]);
    expect(decide(f, "metadata")).toMatchObject({ allowed: false, status: 404 });
  });
  it("a delegation stops counting once the user is no longer ADMIN", () => {
    expect(allowed(facts({ hasActiveDelegation: true }))).toEqual([]);
  });
  it("a delegated admin who is also shared DOWNLOAD gets the union", () => {
    expect(allowed(facts({ actor: { id: "u", role: "ADMIN" }, hasActiveDelegation: true, level: "DOWNLOAD" }))).toEqual(CAPS.filter((c) => c !== "appoint"));
  });
  it("unrelated users and missing documents are both 404 (no enumeration)", () => {
    expect(decide(facts({}), "view")).toMatchObject({ allowed: false, status: 404 });
    expect(decide(facts({ document: null }), "view")).toMatchObject({ allowed: false, status: 404 });
  });
  it("a related user lacking the capability gets 403", () => {
    expect(decide(facts({ level: "VIEW" }), "download")).toMatchObject({ allowed: false, status: 403 });
    expect(decide(facts({ level: "DOWNLOAD" }), "manage")).toMatchObject({ allowed: false, status: 403 });
    expect(decide(facts({ actor: { id: "u", role: "ADMIN" }, hasActiveDelegation: true }), "view")).toMatchObject({ allowed: false, status: 403 });
  });
});
