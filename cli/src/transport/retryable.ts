const SAFE_METHODS: ReadonlySet<string> = new Set(["GET", "HEAD", "PUT", "DELETE", "OPTIONS"]);
export type RetryMode = "standard" | "idempotent";
/**
 * Whether a failed attempt may be repeated. 429 is always safe: the server did nothing.
 * 5xx and network errors only for requests that are safe to send twice (GET, PUT, DELETE, or marked idempotent),
 * so a POST that may have worked (create a site, a key) is never repeated.
 */
export function retryable(method: string, mode: RetryMode, status: number | null): boolean {
  if (status === 429) return true;
  const safe = mode === "idempotent" || SAFE_METHODS.has(method.toUpperCase());
  return safe && (status === null || status >= 500);
}
