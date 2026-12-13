// The only place that talks to the network.
//
// Security rules implemented here:
//  - Authentication is the HttpOnly session cookie, which the browser sends (credentials: "include").
//    This code never sees or stores the session token.
//  - The CSRF token (returned by login and /me) is kept in memory only, never in web storage, and
//    is sent as X-CSRF-Token on every state-changing request.
//  - The browser itself adds the exact `Origin` header the server checks; it cannot be set from script.
//  - Private responses are requested with cache: "no-store".
export class ApiError extends Error {
  constructor(
    readonly status: number, // 0 = the server could not be reached
    message: string,
    readonly fields?: Record<string, string>,
    readonly retryAfterSeconds?: number,
    readonly body?: unknown, // the parsed error body, for the few endpoints that return data with an error status
  ) {
    super(message);
    this.name = "ApiError";
  }
}

let csrfToken: string | null = null;
export const setCsrfToken = (token: string | null): void => {
  csrfToken = token;
};

// Called when the server says the session is gone (401) on a request that needed one.
let unauthorizedHandler: (() => void) | null = null;
export const setUnauthorizedHandler = (handler: (() => void) | null): void => {
  unauthorizedHandler = handler;
};

const SAFE = new Set(["GET", "HEAD", "OPTIONS"]);

export type RequestOptions = {
  method?: string;
  body?: unknown;
  form?: FormData;
  signal?: AbortSignal;
  // Login and register legitimately answer 401/409; they must not trigger the "session expired" flow.
  ownsAuthErrors?: boolean;
};

function headersFor(method: string, hasJsonBody: boolean): Record<string, string> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (hasJsonBody) headers["Content-Type"] = "application/json";
  if (!SAFE.has(method) && csrfToken) headers["X-CSRF-Token"] = csrfToken;
  return headers;
}

async function send(path: string, options: RequestOptions): Promise<Response> {
  const method = (options.method ?? "GET").toUpperCase();
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      credentials: "include",
      cache: "no-store",
      signal: options.signal,
      headers: headersFor(method, options.body !== undefined),
      body: options.form ?? (options.body !== undefined ? JSON.stringify(options.body) : undefined),
    });
  } catch (error) {
    if ((error as Error)?.name === "AbortError") throw error;
    throw new ApiError(0, "Cannot reach the server. Check your connection and try again.");
  }

  if (!response.ok) {
    let message = "Something went wrong";
    let fields: Record<string, string> | undefined;
    let parsed: unknown;
    try {
      const data = (await response.json()) as { error?: string; fields?: Record<string, string> };
      parsed = data;
      message = data.error ?? message;
      fields = data.fields;
    } catch {
      /* not JSON: keep the generic message */
    }
    const retry = Number(response.headers.get("Retry-After"));
    if (response.status === 401 && !options.ownsAuthErrors) unauthorizedHandler?.();
    throw new ApiError(response.status, message, fields, Number.isFinite(retry) && retry > 0 ? retry : undefined, parsed);
  }
  return response;
}

export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const response = await send(path, options);
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

// For protected binary content (watermarked pages, downloads). The result is a Blob held in memory;
// callers turn it into a short-lived blob: URL that exists only in this tab (it is not a public or
// signed URL: the server never issues one) and revoke it when done.
export async function requestBlob(path: string, signal?: AbortSignal): Promise<Blob> {
  const response = await send(path, { signal });
  return response.blob();
}

// fetch() cannot report upload progress, so uploads use XMLHttpRequest with the same rules as above.
export function upload<T>(path: string, form: FormData, onProgress: (fraction: number) => void, signal?: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", path);
    xhr.withCredentials = true;
    xhr.setRequestHeader("Accept", "application/json");
    if (csrfToken) xhr.setRequestHeader("X-CSRF-Token", csrfToken);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded / event.total);
    };
    xhr.onerror = () => reject(new ApiError(0, "Cannot reach the server. Check your connection and try again."));
    xhr.onabort = () => reject(new DOMException("Upload cancelled", "AbortError"));
    xhr.onload = () => {
      let data: { error?: string; fields?: Record<string, string> } | undefined;
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        /* ignore */
      }
      if (xhr.status >= 200 && xhr.status < 300) return resolve(data as T);
      if (xhr.status === 401) unauthorizedHandler?.();
      const retry = Number(xhr.getResponseHeader("Retry-After"));
      reject(new ApiError(xhr.status, data?.error ?? "Upload failed", data?.fields, retry > 0 ? retry : undefined));
    };
    signal?.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.send(form);
  });
}

// One friendly sentence per situation. The server's own message is used where it is specific and safe.
export function describeError(error: unknown, fallback = "Something went wrong. Please try again."): string {
  if (!(error instanceof ApiError)) return fallback;
  switch (error.status) {
    case 0:
      return error.message;
    case 401:
      return "Your session has ended. Please sign in again.";
    case 403:
      return "You do not have permission to do that.";
    case 404:
      return "That item was not found, or you no longer have access to it.";
    case 413:
      return "The file is larger than the 10 MB limit.";
    case 429:
      return error.retryAfterSeconds
        ? `Too many attempts. Try again in ${Math.ceil(error.retryAfterSeconds / 60) > 1 ? `${Math.ceil(error.retryAfterSeconds / 60)} minutes` : `${error.retryAfterSeconds} seconds`}.`
        : "Too many attempts. Try again later.";
    case 500:
    case 502:
    case 503:
      return error.message && error.message !== "Internal server error" ? error.message : "The server had a problem. Please try again shortly.";
    default:
      return error.message || fallback;
  }
}
