/** Where a counter stands after this request. `resetAt` is epoch milliseconds. */
export type RateInfo = { limit: number; remaining: number; resetAt: number };

/** `X-RateLimit-*` headers (reset in epoch seconds), plus `Retry-After` (seconds) when the limit is hit. */
export function rateHeaders(
  info: RateInfo,
  state: "allowed" | "exceeded" = "allowed",
): Record<string, string> {
  const headers: Record<string, string> = {
    "X-RateLimit-Limit": String(info.limit),
    "X-RateLimit-Remaining": String(Math.max(0, info.remaining)),
    "X-RateLimit-Reset": String(Math.ceil(info.resetAt / 1000)),
  };
  if (state === "exceeded") {
    headers["Retry-After"] = String(Math.max(1, Math.ceil((info.resetAt - Date.now()) / 1000)));
  }
  return headers;
}
