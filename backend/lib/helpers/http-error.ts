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
type ErrorOptions = { message: string; headers?: Record<string, string>; details?: ErrorDetail[] };
/** Carry a client-facing error code, status, message and optional response metadata. */
export class HttpError extends Error {
  readonly status: ErrorStatus;
  readonly code: string;
  /** Extra response headers, e.g. `Retry-After` on 429. */
  readonly headers: Record<string, string> | undefined;
  readonly details: ErrorDetail[] | undefined;

  constructor(status: ErrorStatus, code: string, options: string | ErrorOptions) {
    const { message, headers, details } =
      typeof options === "string" ? { message: options } : options;
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.code = code;
    this.headers = headers;
    this.details = details;
  }
}
