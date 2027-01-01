import { networkDetail } from "../network-detail";
import { readErrorBody } from "../read-error-body";
import { readText } from "../read-text";
import { CliError } from "../types";
import type { Io } from "../types";
import { backoff } from "./backoff";
import { parseRetryAfter } from "./parse-retry-after";
import { retryable } from "./retryable";
import type { RetryMode } from "./retryable";
/** Retries after the first attempt. With backoff 0.5, 1, 2, 4 s (plus jitter) a request gives up after about 8 s of waiting. */
export const MAX_RETRIES = 4;
/** A Retry-After longer than this is not waited for: the error says when to try again instead. */
export const MAX_RETRY_AFTER_MS = 60_000;
export type ApiOptions = { onRetry?: (text: string) => void; random?: () => number };
type Transport = Pick<Io, "fetch" | "sleep" | "now">;
type Attempt = { res: Response; failure: null } | { res: null; failure: CliError };
async function sendAttempt(io: Transport, url: string, init: RequestInit): Promise<Attempt> {
  try {
    return { res: await io.fetch(url, init), failure: null };
  } catch (error) {
    const failure = new CliError(`Can't reach ${new URL(url).origin}: ${networkDetail(error)}`, {
      code: "network_error",
      hint: "Check your connection and --api-url.",
    });
    return { res: null, failure };
  }
}
function retryReason(status: number | null): string {
  if (status === 429) return "Rate limited";
  return status === null ? "Network error" : `Server error ${status}`;
}
// Do not replay a change after maintenance ends without the user's knowledge.
async function readOnly(res: Response): Promise<boolean> {
  if (res.status !== 503 || !res.headers.get("content-type")?.includes("application/json")) {
    return false;
  }
  const body = await readErrorBody(res.clone());
  return body?.code === "read_only";
}
async function retryDelay(
  res: Response | null,
  io: Transport,
  attempt: { index: number; options: ApiOptions },
): Promise<number | null> {
  if (!res) return backoff(attempt.index, attempt.options.random);
  if (await readOnly(res)) return null;
  const after = parseRetryAfter(res.headers.get("retry-after"), io.now());
  if (after !== null && after > MAX_RETRY_AFTER_MS) return null;
  const wait = after ?? backoff(attempt.index, attempt.options.random);
  await readText(res);
  return wait;
}
function unwrapAttempt(result: Attempt): Response {
  if (result.res) return result.res;
  throw result.failure;
}
/** Send an API or signed request with bounded backoff, respecting Retry-After and maintenance. */
export async function sendWithRetries(
  io: Transport,
  request: { url: string; init: RequestInit; mode: RetryMode },
  apiOpts: ApiOptions,
): Promise<Response> {
  const { url, init, mode } = request;
  const method = init.method ?? "GET";
  for (let attempt = 0; ; attempt++) {
    const result = await sendAttempt(io, url, init);
    const { res } = result;
    const status = res?.status ?? null;
    if (attempt >= MAX_RETRIES || !retryable(method, mode, status)) {
      return unwrapAttempt(result);
    }
    const wait = await retryDelay(res, io, { index: attempt, options: apiOpts });
    if (wait === null) {
      return unwrapAttempt(result);
    }
    apiOpts.onRetry?.(
      `${retryReason(status)}; retrying in ${(wait / 1000).toFixed(1)} s (${attempt + 1}/${MAX_RETRIES})`,
    );
    await io.sleep(wait);
  }
}
