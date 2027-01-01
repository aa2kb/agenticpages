const CODE_BY_STATUS: ReadonlyMap<number, string> = new Map([
  [400, "invalid_request"],
  [401, "unauthorized"],
  [403, "forbidden"],
  [404, "not_found"],
  [409, "conflict"],
  [413, "payload_too_large"],
  [422, "idempotency_key_reused"],
  [429, "rate_limited"],
  [503, "unavailable"],
]);

type ErrorExample = { error: { code: string; message: string; requestId: string } };

/** An example error body for a status, with the message that fits it. */
export function errorExample(status: number, message: string): ErrorExample {
  return {
    error: {
      code: CODE_BY_STATUS.get(status) ?? "internal_error",
      message,
      requestId: "req_8Hq2kLm4Np6Rs8Tv0Wx2",
    },
  };
}
