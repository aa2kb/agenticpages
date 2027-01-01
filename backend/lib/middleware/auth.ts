import { and, eq, isNull } from "drizzle-orm";
/**
 * Who is calling. Two ways in: an API key (`Authorization: Bearer ap_...` or `x-api-key`) anywhere, or the host-only
 * session cookie on the app host. Everything under /api needs a user unless it is listed as public.
 * Cookie requests that change data also need a same-origin proof (docs/decisions/auth-session.md).
 */
import type { Context, MiddlewareHandler } from "hono";
import { getCookie } from "hono/cookie";

import { apiKeys, sessions, users } from "../../db/schema";
import { forbidden, unauthorized } from "../helpers/errors";
import { sha256Hex, timingSafeEqual } from "../helpers/hash";
import { classifyHost, hostnameOf } from "../helpers/hosts";
import { logFailure } from "../helpers/log-failure";
import { paused } from "../helpers/read-only";
import { hasAccountAccess } from "../services/account-access";
import type { AppEnv } from "../types";

export const API_KEY_PREFIX = "ap_";

/** Choose the console session cookie name for this connection. */
export const sessionCookieName = (appUrl: string): "__Host-ap_session" | "ap_session" =>
  appUrl.startsWith("https:") ? "__Host-ap_session" : "ap_session";

/** API paths that need no signed-in user. Everything else under /api is deny-by-default. */
const PUBLIC: [method: string, pattern: RegExp][] = [
  ["GET", /^\/api\/health$/],
  ["GET", /^\/api\/openapi\.json$/],
  ["GET", /^\/api\/sites\/reserved-subdomains$/],
  ["GET", /^\/api\/sites\/available-domains$/],
  // Signed upload links (from presign) carry their own token; the handler checks it or an API key.
  ["PUT", /^\/api\/sites\/[^/]+\/versions\/\d+\/files\/.+$/],
  ["POST", /^\/api\/session\/exchange$/],
  ["POST", /^\/api\/session\/logout$/],
  // Only says whether a console session exists; readable with credentials by the landing origin only (lib/app.ts).
  ["GET", /^\/api\/session\/status$/],
  ["GET", /^\/api\/session\/status$/],
  ["GET", /^\/api\/connect\/app-info$/],
  ["POST", /^\/api\/connect\/exchange$/],
  ["POST", /^\/api\/connect\/device$/],
  ["POST", /^\/api\/connect\/device\/poll$/],
  ["POST", /^\/api\/webhooks\/clerk$/],
  ["GET", /^\/api\/connect\/authorize$/],
  // The page viewer works for readers without an account; each handler checks who is reading (lib/routes/viewer.ts).
  ["GET", /^\/api\/view\/[^/]+$/],
  ["GET", /^\/api\/reader\/(me|invite|open\.gif)$/],
  ["HEAD", /^\/api\/reader\/open\.gif$/],
  ["POST", /^\/api\/reader\/(send-code|verify|logout|invite)$/],
  ["GET", /^\/api\/sites\/[^/]+\/comments$/],
  ["POST", /^\/api\/sites\/[^/]+\/comments$/],
  ["PATCH", /^\/api\/comments\/[^/]+$/],
  ["DELETE", /^\/api\/comments\/[^/]+$/],
];
/** Service endpoints (cron triggers) check their own token. */
const SERVICE = /^\/api\/cron\//;

const isPublic = (method: string, path: string): boolean =>
  PUBLIC.some(([m, re]) => m === method && re.test(path));

async function userFromApiKey(c: Parameters<MiddlewareHandler<AppEnv>>[0]): Promise<boolean> {
  const header = c.req.header("authorization");
  const raw =
    (header?.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : null) ??
    c.req.header("x-api-key") ??
    null;
  if (!raw || !raw.startsWith(API_KEY_PREFIX)) return false;
  const db = c.get("db");
  const hash = await sha256Hex(raw);
  const [row] = await db
    .select({ key: apiKeys, user: users })
    .from(apiKeys)
    .innerJoin(users, eq(users.id, apiKeys.userId))
    .where(and(eq(apiKeys.keyHash, hash), isNull(apiKeys.revokedAt)))
    .limit(1);
  if (!row || !hasAccountAccess(row.user)) {
    throw unauthorized("This API key is not valid or was revoked");
  }
  c.set("user", row.user);
  c.set("apiKey", row.key);
  c.set("via", "api_key");
  // Best effort, at most once an hour per key, so reads stay cheap.
  if (
    !paused(c.env) &&
    (!row.key.lastUsedAt || Date.now() - row.key.lastUsedAt.getTime() > 3_600_000)
  ) {
    // Finish before the request pool closes, even when both connections were busy.
    await db
      .update(apiKeys)
      .set({ lastUsedAt: new Date() })
      .where(eq(apiKeys.id, row.key.id))
      .catch(logFailure("api_key.record_use"));
  }
  return true;
}

async function userFromSession(c: Parameters<MiddlewareHandler<AppEnv>>[0]): Promise<boolean> {
  if (classifyHost(hostnameOf(c.req.raw), c.env).kind !== "app") return false;
  const value = getCookie(c, sessionCookieName(c.env.APP_URL));
  if (!value) return false;
  const db = c.get("db");
  const id = await sha256Hex(value);
  const [row] = await db
    .select({ session: sessions, user: users })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(eq(sessions.id, id))
    .limit(1);
  if (!row || row.session.expiresAt.getTime() <= Date.now() || !hasAccountAccess(row.user)) {
    return false;
  }
  c.set("user", row.user);
  c.set("session", row.session);
  c.set("via", "session");
  return true;
}

/** Same-origin proof for cookie requests that change data: Origin (or Sec-Fetch-Site) plus a custom header. */
export function assertSameOrigin(c: Context<AppEnv>): void {
  const origin = c.req.header("origin");
  const appOrigin = new URL(c.env.APP_URL).origin;
  const fetchSite = c.req.header("sec-fetch-site");
  const ok = origin ? origin === appOrigin : fetchSite === "same-origin";
  if (!ok || c.req.header("x-ap-csrf") !== "1") {
    throw forbidden("This request must come from the console");
  }
}

const SAFE: ReadonlySet<string> = new Set(["GET", "HEAD", "OPTIONS"]);

/** Reads who is calling. Runs for every /api request; sets `user` when the caller is known. */
export const authenticate: MiddlewareHandler<AppEnv> = async (c, next) => {
  const path = c.req.path;
  // Signed deliveries have their own authentication. Ignore any ambient cookie
  // or key so nothing can write usage, idempotency or rate data before verification.
  if (path === "/api/webhooks/clerk" && c.req.method === "POST") return next();
  if (path.startsWith("/api/") && path !== "/api/reader/open.gif") {
    const viaKey = await userFromApiKey(c);
    if (!viaKey && (await userFromSession(c)) && !SAFE.has(c.req.method)) assertSameOrigin(c);
  }
  await next();
};

/** Deny by default: a signed-in user is needed for every /api path that is not public or a service endpoint. */
export const requireUser: MiddlewareHandler<AppEnv> = async (c, next) => {
  const path = c.req.path;
  if (!path.startsWith("/api/") || SERVICE.test(path) || isPublic(c.req.method, path)) {
    return next();
  }
  if (!c.get("user")) throw unauthorized();
  await next();
};

/** Require an authenticated administrator before dispatch. */
export const requireAdmin: MiddlewareHandler<AppEnv> = async (c, next) => {
  const user = c.get("user");
  if (!user) throw unauthorized();
  if (!user.isAdmin) throw forbidden("Admins only");
  await next();
};

/** Cron and system endpoints: `Authorization: Bearer <SERVICE_ACCOUNT_API_TOKEN>`. */
export const requireService: MiddlewareHandler<AppEnv> = async (c, next) => {
  const expected = c.env.SERVICE_ACCOUNT_API_TOKEN;
  const given = c.req.header("authorization")?.replace(/^bearer\s+/i, "") ?? "";
  if (!expected || !timingSafeEqual(given, expected)) throw unauthorized("Service token required");
  await next();
};
