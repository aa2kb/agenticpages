import { sql } from "drizzle-orm";
import type { Context } from "hono";

import { rateLimits } from "../../db/schema";
import { paused } from "../helpers/read-only";
import type { AppEnv } from "../types";
import type { Db } from "./db";
import { HttpError } from "./errors";

/** Where a counter stands after this request. `resetAt` is epoch milliseconds. */
export type RateInfo = { limit: number; remaining: number; resetAt: number };

/** `X-RateLimit-*` headers (reset in epoch seconds), plus `Retry-After` (seconds) when the limit is hit. */
export function rateHeaders(info: RateInfo, exceeded = false): Record<string, string> {
  const headers: Record<string, string> = {
    "X-RateLimit-Limit": String(info.limit),
    "X-RateLimit-Remaining": String(Math.max(0, info.remaining)),
    "X-RateLimit-Reset": String(Math.ceil(info.resetAt / 1000)),
  };
  if (exceeded) {
    headers["Retry-After"] = String(Math.max(1, Math.ceil((info.resetAt - Date.now()) / 1000)));
  }
  return headers;
}

/**
 * Fixed-window counter in PostgreSQL. Throws 429 `rate_limited` (with `Retry-After` and `X-RateLimit-*`) when `limit` is
 * exceeded within `windowMs` for `key`. Returns where the counter stands.
 */
export async function rateLimit(
  db: Db,
  key: string,
  limit: number,
  windowMs: number,
  message = "Too many attempts. Try again in a few minutes",
): Promise<RateInfo> {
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
    throw new HttpError(429, "rate_limited", { message, headers: rateHeaders(info, true) });
  }
  return info;
}

/** `rateLimit` that also puts the `X-RateLimit-*` headers on the response. */
export async function limitRequest(
  c: Context<AppEnv>,
  key: string,
  limit: number,
  windowMs: number,
  message?: string,
): Promise<RateInfo> {
  if (paused(c.env)) return { limit, remaining: limit, resetAt: Date.now() + windowMs };
  const info = await rateLimit(c.get("db"), key, limit, windowMs, message);
  for (const [k, v] of Object.entries(rateHeaders(info))) c.header(k, v);
  return info;
}

/** The caller's IP as Cloudflare saw it. */
export const clientIp = (c: Context): string => c.req.header("cf-connecting-ip") ?? "unknown";

/** Requests per minute for one API key or console session, across every endpoint. */
export const GLOBAL_LIMIT_PER_MINUTE = 600;
