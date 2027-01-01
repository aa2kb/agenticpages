/**
 * An API error: `{ "error": { "code": "snake_case", "message": "…" } }` with the status.
 * Conventions (codes, details, request ids): docs/features/api-conventions.md.
 */
export type ErrorStatus =
  | 400
  | 401
  | 403
  | 404
  | 405
  | 409
  | 410
  | 413
  | 415
  | 422
  | 429
  | 500
  | 502
  | 503;

/** One field problem of a validation error. `path` is dotted, e.g. `files.0.path`. */
export type ErrorDetail = { path: string; message: string };

export class HttpError extends Error {
  constructor(
    public status: ErrorStatus,
    public code: string,
    message: string,
    /** Extra response headers, e.g. `Retry-After` on 429. */
    public headers?: Record<string, string>,
    public details?: ErrorDetail[],
  ) {
    super(message);
  }
}

export const badRequest = (message: string, code = "invalid_request") =>
  new HttpError(400, code, message);
export const unauthorized = (message = "Sign in or send an API key") =>
  new HttpError(401, "unauthorized", message);
export const forbidden = (message = "You don't have access to this") =>
  new HttpError(403, "forbidden", message);
export const notFound = (what = "Not found") => new HttpError(404, "not_found", what);
export const conflict = (message: string, code = "conflict") => new HttpError(409, code, message);

/** Default code for a bare HTTP status (Hono's own exceptions, body limits). */
export const codeForStatus = (status: number): string =>
  ({
    400: "invalid_request",
    401: "unauthorized",
    403: "forbidden",
    404: "not_found",
    405: "method_not_allowed",
    409: "conflict",
    413: "payload_too_large",
    415: "unsupported_media_type",
    422: "unprocessable",
    429: "rate_limited",
    503: "unavailable",
  })[status] ?? (status >= 500 ? "internal_error" : "invalid_request");
