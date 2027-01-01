import type { OpenApiHeader } from "./open-api-types";

/** What decides which headers an answer has. */
type ResponseKind = {
  readonly access: string;
  readonly repeatable: boolean;
  readonly status: number;
};

const FIRST_REDIRECT = 300;
const TOO_MANY_REQUESTS = 429;

const describe = (description: string, type = "string"): OpenApiHeader => ({
  description,
  schema: { type },
});

/** The headers that every answer of this kind has: request id, rate limits, and the marker of a repeated answer. */
export function listResponseHeaders({
  access,
  repeatable,
  status,
}: ResponseKind): Record<string, OpenApiHeader> {
  const limited = status === TOO_MANY_REQUESTS;
  return {
    "x-request-id": describe(
      "Id of this request. Send your own (8 to 128 of `A-Z a-z 0-9 . _ : -`) or get a generated one. Also in error bodies as `error.requestId`.",
    ),
    ...((access !== "public" || limited) && {
      "X-RateLimit-Limit": describe("Requests allowed in the current window.", "integer"),
      "X-RateLimit-Remaining": describe("Requests left in the current window.", "integer"),
      "X-RateLimit-Reset": describe("When the window resets, in Unix seconds.", "integer"),
    }),
    ...(limited && {
      "Retry-After": describe("Seconds to wait before trying again.", "integer"),
    }),
    ...(repeatable &&
      status < FIRST_REDIRECT && {
        "Idempotent-Replayed": describe(
          "`true` when this is the stored response of an earlier request with the same `Idempotency-Key`.",
        ),
      }),
  };
}
