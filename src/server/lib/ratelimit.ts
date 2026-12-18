import { rateLimits } from "../../db/schema";
import { sql } from "drizzle-orm";
import type { Db } from "./db";
import { HttpError } from "./errors";

/** Fixed-window counter in D1. Throws 429 when `limit` is exceeded within `windowMs` for `key`. */
export async function rateLimit(db: Db, key: string, limit: number, windowMs: number): Promise<void> {
  const now = Date.now();
  const resetAt = now + windowMs;
  // Reset an expired window, otherwise count up. One statement, so it is atomic in D1.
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
    .returning({ count: rateLimits.count });
  if ((row?.count ?? 1) > limit) throw new HttpError(429, "rate_limited", "Too many attempts. Try again in a few minutes");
}
