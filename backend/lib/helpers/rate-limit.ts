import { sql } from "drizzle-orm";

import { rateLimits } from "../../db/schema";
import type { Db } from "./db";
import { HttpError } from "./errors";
import { rateHeaders } from "./rate-headers";
import type { RateInfo } from "./rate-headers";
import type { RatePolicy } from "./rate-policies";
/**
 * Fixed-window counter in PostgreSQL. Throws 429 `rate_limited` (with `Retry-After` and `X-RateLimit-*`) when `limit` is
 * exceeded within `windowMs` for `key`. Returns where the counter stands.
 */
export async function rateLimit(db: Db, key: string, policy: RatePolicy): Promise<RateInfo> {
  const { limit, windowMs, message = "Too many attempts. Try again in a few minutes" } = policy;
  const now = Date.now();
  const resetAt = now + windowMs;
  // Reset an expired window, otherwise count up. One statement, so it is atomic in PostgreSQL.
  const [row] = await db
    .insert(rateLimits)
    .values({ key, count: 1, resetAt: new Date(resetAt) })
    .onConflictDoUpdate({
      target: rateLimits.key,
      set: {
        count: sql`case when ${rateLimits.resetAt} <= ${now} then 1 else ${rateLimits.count} + 1 end`,
        resetAt: sql`case when ${rateLimits.resetAt} <= ${now} then ${resetAt} else ${rateLimits.resetAt} end`,
      },
    })
    .returning({ count: rateLimits.count, resetAt: rateLimits.resetAt });
  const count = row?.count ?? 1;
  const info: RateInfo = {
    limit,
    remaining: limit - count,
    resetAt: row?.resetAt ? new Date(row.resetAt).getTime() : resetAt,
  };
  if (count > limit) {
    throw new HttpError(429, "rate_limited", { message, headers: rateHeaders(info, "exceeded") });
  }
  return info;
}
