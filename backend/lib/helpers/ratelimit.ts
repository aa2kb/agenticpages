import type { Context } from "hono";

import { paused } from "../helpers/read-only";
import type { AppEnv } from "../types";
import { rateHeaders } from "./rate-headers";
import type { RateInfo } from "./rate-headers";
import { rateLimit } from "./rate-limit";
import type { RatePolicy } from "./rate-policies";

export { limits, GLOBAL_LIMIT_PER_MINUTE } from "./rate-policies";
export { clientIp } from "./client-ip";
export { rateHeaders } from "./rate-headers";
export type { RateInfo } from "./rate-headers";
export { rateLimit } from "./rate-limit";
/** `rateLimit` that also puts the `X-RateLimit-*` headers on the response. */
export async function limitRequest(
  c: Context<AppEnv>,
  key: string,
  policy: RatePolicy,
): Promise<RateInfo> {
  const { limit, windowMs } = policy;
  if (paused(c.env)) return { limit, remaining: limit, resetAt: Date.now() + windowMs };
  const info = await rateLimit(c.get("db"), key, policy);
  for (const [name, value] of Object.entries(rateHeaders(info))) c.header(name, value);
  return info;
}
