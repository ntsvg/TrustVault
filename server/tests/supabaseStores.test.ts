// The Supabase adapters against a stub of the SDK. This proves OUR calls (private bucket check, write-once,
// error mapping). It does NOT prove behaviour against a real Supabase project: see docs/MODULE-3.md and scripts/smoke-supabase.ts.
import { beforeEach, describe, expect, it, vi } from "vitest";

const calls: { op: string; args: unknown[] }[] = [];
const files = new Map<string, Buffer>();
let bucketPublic = false;

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    storage: {
      getBucket: async () => ({ data: { public: bucketPublic }, error: null }),
      from: (bucket: string) => ({
        upload: async (key: string, body: Buffer, options: unknown) => {
          calls.push({ op: "upload", args: [bucket, key, options] });
          if (files.has(`${bucket}/${key}`)) return { error: { message: "The resource already exists" } };
          files.set(`${bucket}/${key}`, Buffer.from(body));
          return { error: null };
        },
        download: async (key: string) => {
          const body = files.get(`${bucket}/${key}`);
          return body ? { data: new Blob([new Uint8Array(body)]), error: null } : { data: null, error: { message: "not found" } };
        },
        remove: async (keys: string[]) => {
          calls.push({ op: "remove", args: [bucket, keys] });
          keys.forEach((k) => files.delete(`${bucket}/${k}`));
          return { error: null };
        },
        list: async (_path: string, o: { limit: number; offset: number }) => {
          const names = [...files.keys()].filter((k) => k.startsWith(`${bucket}/`)).map((k) => k.slice(bucket.length + 1)).sort();
          return { data: names.slice(o.offset, o.offset + o.limit).map((name) => ({ name })), error: null };
        },
      }),
    },
  }),
}));

const { SupabaseObjectStore, ObjectNotFoundError } = await import("../src/storage/objectStore.js");
const { SupabaseAnchorStore, AnchorExistsError } = await import("../src/audit/anchors.js");

beforeEach(() => {
  calls.length = 0;
  files.clear();
  bucketPublic = false;
});

describe("SupabaseObjectStore (stubbed SDK)", () => {
  it("uploads as opaque octet-stream with upsert disabled, reads back, deletes", async () => {
    const store = new SupabaseObjectStore("https://x.supabase.co", "sb_secret_x", "docs");
    await store.put("documents/k1", Buffer.from("hello"));
    expect(calls[0]).toEqual({ op: "upload", args: ["docs", "documents/k1", { contentType: "application/octet-stream", upsert: false }] });
    expect((await store.get("documents/k1")).toString()).toBe("hello");
    await expect(store.put("documents/k1", Buffer.from("again"))).rejects.toThrow(/storage upload failed/);
    await store.delete("documents/k1");
    await expect(store.get("documents/k1")).rejects.toBeInstanceOf(ObjectNotFoundError);
  });

  it("refuses a public bucket", async () => {
    const store = new SupabaseObjectStore("https://x.supabase.co", "sb_secret_x", "docs");
    await expect(store.assertPrivate()).resolves.toBeUndefined();
    bucketPublic = true;
    await expect(store.assertPrivate()).rejects.toThrow(/public/);
  });
});

describe("SupabaseAnchorStore (stubbed SDK)", () => {
  const anchor = (seq: string) => ({ seq, hash: "a".repeat(64), keyId: "k", anchoredAt: "2026-12-10T00:00:00.000Z", sig: "s" });

  it("is write-once and lists every anchor across pages", async () => {
    const store = new SupabaseAnchorStore("https://x.supabase.co", "sb_secret_x", "anchors");
    for (let i = 1; i <= 130; i += 1) await store.put(anchor(String(i)));
    await expect(store.put(anchor("5"))).rejects.toBeInstanceOf(AnchorExistsError);
    expect(await store.list()).toHaveLength(130);
  });

  it("refuses a public anchor bucket", async () => {
    bucketPublic = true;
    await expect(new SupabaseAnchorStore("https://x.supabase.co", "sb_secret_x", "anchors").assertPrivate()).rejects.toThrow(/public/);
  });
});
