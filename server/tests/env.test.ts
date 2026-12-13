import { describe, expect, it } from "vitest";
import { parseEnv } from "../src/config/env.js";
import { validEnv } from "./helpers.js";

const parse = (changes: Record<string, string>) => () => parseEnv({ ...validEnv, ...changes });
const supabase = {
  STORAGE_DRIVER: "supabase",
  SUPABASE_URL: "https://example.supabase.co",
  SUPABASE_ANCHOR_BUCKET: "tv-anchors",
  SUPABASE_SECRET_KEY: "sb_secret_example",
  SUPABASE_BUCKET: "documents",
};

describe("environment validation", () => {
  it("accepts a valid configuration", () => {
    expect(parse({})).not.toThrow();
    expect(parse({ ...supabase, NODE_ENV: "production", APP_ORIGIN: "https://vault.example.com" })).not.toThrow();
  });

  it.each([
    ["a short secret", { CSRF_SECRET: Buffer.alloc(16).toString("base64") }, /CSRF_SECRET/],
    ["a reused secret", { CSRF_SECRET: validEnv.AUDIT_HMAC_KEY! }, /must differ/],
    ["an origin with a path", { APP_ORIGIN: "http://localhost:5173/app" }, /APP_ORIGIN/],
    ["http in production", { ...supabase, NODE_ENV: "production" }, /https/],
    ["memory storage in production", { NODE_ENV: "production", APP_ORIGIN: "https://a.example" }, /STORAGE_DRIVER/],
    ["missing Supabase settings", { STORAGE_DRIVER: "supabase" }, /SUPABASE_BUCKET/],
    ["a publishable key", { ...supabase, SUPABASE_SECRET_KEY: "sb_publishable_x" }, /publishable/],
  ])("rejects %s", (_name, changes, message) => {
    expect(parse(changes)).toThrow(message);
  });

  it("never prints secret values in errors", () => {
    expect(parse({ CSRF_SECRET: "hunter2-not-base64!" })).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining("hunter2") }),
    );
  });
});

describe("anchor settings", () => {
  const parseAnchor = (extra: Record<string, string>) => () => parseEnv({ ...validEnv, ...extra });
  it("defaults the anchor driver to the storage driver, and needs its own settings", () => {
    expect(parseAnchor({})).not.toThrow();
    expect(parseAnchor({ ANCHOR_DRIVER: "file" })).toThrow(/ANCHOR_DIR/);
    expect(parseAnchor({ ANCHOR_DRIVER: "file", ANCHOR_DIR: "/var/anchors" })).not.toThrow();
    expect(parseAnchor({ ...supabase, SUPABASE_ANCHOR_BUCKET: "" })).toThrow(/SUPABASE_ANCHOR_BUCKET/);
    expect(parseAnchor({ ...supabase, SUPABASE_ANCHOR_BUCKET: "documents" })).toThrow(/must differ/);
  });
  it("refuses memory anchors in production", () => {
    const production = { NODE_ENV: "production", APP_ORIGIN: "https://vault.example.com", ...supabase };
    expect(parseAnchor({ ...production, ANCHOR_DRIVER: "memory" })).toThrow(/ANCHOR_DRIVER/);
    expect(parseAnchor({ ...production, SUPABASE_ANCHOR_BUCKET: "tv-anchors" })).not.toThrow();
  });
});
