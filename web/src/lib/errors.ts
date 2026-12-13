import { ApiError, describeError } from "../api/client";

// For forms that act on a document: the server's own sentence is shown when it is specific
// ("No user with that email", "You cannot grant access to yourself"), otherwise a generic one.
export function actionError(error: unknown, fallback?: string): string {
  if (error instanceof ApiError && [400, 403, 404, 422].includes(error.status) && error.message && error.message !== "Not found" && error.message !== "Forbidden") {
    return error.message;
  }
  return describeError(error, fallback);
}
