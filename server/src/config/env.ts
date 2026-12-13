// Validates configuration once, at boot. A bad value stops the server (fail closed).
import { z } from "zod";

const secretKey = z
  .string()
  .regex(/^[A-Za-z0-9+/]+={0,2}$/, "must be base64")
  .refine((value) => Buffer.from(value, "base64").length >= 32, "must decode to at least 32 bytes");

const postgresUrl = z
  .string()
  .refine((value) => /^postgres(ql)?:\/\//.test(value) && URL.canParse(value), "must be a postgresql:// URL");

const origin = z
  .string()
  .refine((value) => URL.canParse(value) && new URL(value).origin === value, "must be an exact origin, no path or trailing slash");

// An empty line such as `SUPABASE_URL=` means "not set".
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === "" ? undefined : value), schema.optional());

const schema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    APP_ORIGIN: origin,
    TRUST_PROXY: z.coerce.number().int().min(0).max(5).default(0),
    DATABASE_URL: postgresUrl,
    CSRF_SECRET: secretKey,
    AUDIT_HMAC_KEY: secretKey,
    AUDIT_KEY_ID: z.string().regex(/^[A-Za-z0-9_-]{1,32}$/),
    STORAGE_DRIVER: z.enum(["memory", "supabase"]),
    SUPABASE_URL: optional(z.url({ protocol: /^https$/ })),
    SUPABASE_SECRET_KEY: optional(
      z.string().refine((value) => !value.startsWith("sb_publishable_"), "is a publishable key; a secret key is required"),
    ),
    SUPABASE_BUCKET: optional(z.string().min(1)),
    // Where audit-chain anchors are written. Defaults to the storage driver's kind.
    ANCHOR_DRIVER: optional(z.enum(["memory", "file", "supabase"])),
    ANCHOR_DIR: optional(z.string().min(1)),
    SUPABASE_ANCHOR_BUCKET: optional(z.string().min(1)),
  })
  .superRefine((env, ctx) => {
    const fail = (path: string, message: string) => ctx.addIssue({ code: "custom", path: [path], message });

    if (env.CSRF_SECRET === env.AUDIT_HMAC_KEY) fail("AUDIT_HMAC_KEY", "must differ from CSRF_SECRET");

    if (env.STORAGE_DRIVER === "supabase") {
      for (const name of ["SUPABASE_URL", "SUPABASE_SECRET_KEY", "SUPABASE_BUCKET"] as const) {
        if (!env[name]) fail(name, "is required when STORAGE_DRIVER=supabase");
      }
    }

    const anchors = anchorDriver(env);
    if (anchors === "file" && !env.ANCHOR_DIR) fail("ANCHOR_DIR", "is required when ANCHOR_DRIVER=file");
    if (anchors === "supabase") {
      for (const name of ["SUPABASE_URL", "SUPABASE_SECRET_KEY", "SUPABASE_ANCHOR_BUCKET"] as const) {
        if (!env[name]) fail(name, "is required when the anchor driver is supabase");
      }
      if (env.SUPABASE_ANCHOR_BUCKET && env.SUPABASE_ANCHOR_BUCKET === env.SUPABASE_BUCKET) {
        fail("SUPABASE_ANCHOR_BUCKET", "must differ from SUPABASE_BUCKET (anchors live in their own bucket)");
      }
    }

    if (env.NODE_ENV === "production") {
      if (anchors === "memory") fail("ANCHOR_DRIVER", "must be file or supabase in production (memory anchors vanish on restart)");
      if (!env.APP_ORIGIN.startsWith("https://")) fail("APP_ORIGIN", "must use https in production");
      if (env.STORAGE_DRIVER !== "supabase") fail("STORAGE_DRIVER", "must be supabase in production");
    }
  });

export type Env = z.infer<typeof schema>;

// The anchor store defaults to the same kind as the document store.
export function anchorDriver(env: Pick<Env, "ANCHOR_DRIVER" | "STORAGE_DRIVER">): "memory" | "file" | "supabase" {
  return env.ANCHOR_DRIVER ?? env.STORAGE_DRIVER;
}

export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = schema.safeParse(source);
  if (result.success) return result.data;

  // Report names and reasons only. Never echo values: they may be secrets.
  const problems = result.error.issues.map((issue) => `  ${issue.path.join(".")}: ${issue.message}`);
  throw new Error(`Invalid environment configuration:\n${problems.join("\n")}`);
}
