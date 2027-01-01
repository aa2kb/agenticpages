export { HttpError } from "./http-error";
export type { ErrorDetail, ErrorStatus } from "./http-error";
export { badRequest } from "./bad-request";
export { unauthorized } from "./unauthorized";
export { forbidden } from "./forbidden";
export { notFound } from "./not-found";
export { conflict } from "./conflict";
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
