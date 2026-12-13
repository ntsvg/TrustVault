import type { ErrorRequestHandler, RequestHandler } from "express";

// An error whose message is safe to show to the client.
export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly options: { headers?: Record<string, string>; details?: Record<string, unknown> } = {},
  ) {
    super(message);
  }
}

export const notFound: RequestHandler = (_req, res) => {
  res.status(404).json({ error: "Not found" });
};

// HttpError messages are written by us and are safe to send. Anything else gets
// a generic message; the details stay in the server log.
export const errorHandler: ErrorRequestHandler = (error, _req, res, next) => {
  if (res.headersSent) return next(error);

  if (error instanceof HttpError) {
    res.set(error.options.headers ?? {});
    res.status(error.status).json({ error: error.message, ...error.options.details });
    return;
  }

  const status = Number.isInteger(error?.status) && error.status >= 400 && error.status < 500 ? error.status : 500;
  if (status === 500) console.error(error);
  const message = status === 500 ? "Internal server error" : status === 413 ? "Payload too large" : "Bad request";
  res.status(status).json({ error: message });
};
