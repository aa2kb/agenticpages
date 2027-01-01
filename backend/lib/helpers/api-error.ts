import type { ErrorDetail } from "./errors";

type Extra = {
  readonly details?: ErrorDetail[] | undefined;
  readonly requestId?: string;
};

type ApiError = {
  readonly error: Extra & { readonly code: string; readonly message: string };
};

/** The body of every error answer of the API. */
export function apiError(code: string, message: string, extra: Extra = {}): ApiError {
  return {
    error: {
      code,
      message,
      ...(extra.details ? { details: extra.details } : {}),
      ...(extra.requestId ? { requestId: extra.requestId } : {}),
    },
  };
}
