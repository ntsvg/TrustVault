import type { z } from "zod";
import { HttpError } from "./errors.js";

// Parses a request body. Error messages name the field, never echo the value.
export function parseBody<S extends z.ZodType>(schema: S, body: unknown): z.output<S> {
  const result = schema.safeParse(body);
  if (result.success) return result.data;

  const fields: Record<string, string> = {};
  for (const issue of result.error.issues) {
    const field = String(issue.path[0] ?? "body");
    fields[field] ??= issue.code === "unrecognized_keys" ? "Unexpected field" : issue.message;
  }
  throw new HttpError(400, "Validation failed", { details: { fields } });
}
