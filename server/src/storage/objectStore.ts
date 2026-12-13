// Private object storage for document bytes. The only code that talks to the storage provider.
//
// Rules this interface enforces by design:
//  - Keys are generated here, on the server, never taken from a client.
//  - There is no "get URL" method: nothing can hand out a public or signed link.
//    Bytes only ever flow through the Express app, after an authorization check.
import { randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import type { Env } from "../config/env.js";

export interface ObjectStore {
  put(key: string, bytes: Buffer): Promise<void>;
  get(key: string): Promise<Buffer>;
  delete(key: string): Promise<void>; // deleting a missing object is not an error
  // Startup check; throws if the store could be publicly readable.
  assertPrivate(): Promise<void>;
}

export class ObjectNotFoundError extends Error {}

// 24 random bytes (192 bits): unguessable, and carries no user data (no name, no owner id).
export const newStorageKey = (): string => `documents/${randomBytes(24).toString("base64url")}`;

export class MemoryObjectStore implements ObjectStore {
  readonly objects = new Map<string, Buffer>();
  async put(key: string, bytes: Buffer) {
    if (this.objects.has(key)) throw new Error("object already exists");
    this.objects.set(key, Buffer.from(bytes));
  }
  async get(key: string) {
    const bytes = this.objects.get(key);
    if (!bytes) throw new ObjectNotFoundError(key);
    return Buffer.from(bytes);
  }
  async delete(key: string) {
    this.objects.delete(key);
  }
  async assertPrivate() {}
}

// Supabase Storage through its server-side secret key. The bucket must be private;
// the server refuses to start otherwise. Files are stored as opaque octet-stream.
export class SupabaseObjectStore implements ObjectStore {
  private readonly client;
  constructor(
    url: string,
    secretKey: string,
    private readonly bucket: string,
  ) {
    this.client = createClient(url, secretKey, { auth: { persistSession: false, autoRefreshToken: false } });
  }
  async put(key: string, bytes: Buffer) {
    const { error } = await this.client.storage
      .from(this.bucket)
      .upload(key, bytes, { contentType: "application/octet-stream", upsert: false });
    if (error) throw new Error(`storage upload failed: ${error.message}`);
  }
  async get(key: string) {
    const { data, error } = await this.client.storage.from(this.bucket).download(key);
    if (error || !data) throw new ObjectNotFoundError(key);
    return Buffer.from(await data.arrayBuffer());
  }
  async delete(key: string) {
    const { error } = await this.client.storage.from(this.bucket).remove([key]);
    if (error) throw new Error(`storage delete failed: ${error.message}`);
  }
  async assertPrivate() {
    const { data, error } = await this.client.storage.getBucket(this.bucket);
    if (error || !data) throw new Error(`storage bucket "${this.bucket}" is not reachable`);
    if (data.public) throw new Error(`storage bucket "${this.bucket}" is public; refusing to start`);
  }
}

export function createObjectStore(env: Env): ObjectStore {
  return env.STORAGE_DRIVER === "supabase"
    ? new SupabaseObjectStore(env.SUPABASE_URL!, env.SUPABASE_SECRET_KEY!, env.SUPABASE_BUCKET!)
    : new MemoryObjectStore();
}

// Deletes with a few retries. Used when cleaning up after a failed database transaction or a
// document deletion. Returns false (never throws) so a cleanup problem cannot mask the original error.
export async function deleteWithRetry(store: ObjectStore, key: string, attempts = 3): Promise<boolean> {
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      await store.delete(key);
      return true;
    } catch (error) {
      if (attempt === attempts) console.error(`storage cleanup failed for ${key}`, error);
      else await new Promise((resolve) => setTimeout(resolve, 100 * attempt));
    }
  }
  return false;
}
