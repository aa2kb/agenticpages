import type { MiddlewareHandler } from "hono";

import { unauthorized } from "../helpers/errors";
import type { AppEnv } from "../types";
import { signedInUser } from "./signed-in-user";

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
  ["POST", /^\/api\/reader\/(send-code|verify|logout|invite|invite\/code)$/],
  ["GET", /^\/api\/sites\/[^/]+\/comments$/],
  ["POST", /^\/api\/sites\/[^/]+\/comments$/],
  ["PATCH", /^\/api\/comments\/[^/]+$/],
  ["DELETE", /^\/api\/comments\/[^/]+$/],
];
/** Service endpoints (cron triggers) check their own token. */
const SERVICE = "/api/cron/";

const isPublic = (method: string, path: string): boolean =>
  PUBLIC.some(([m, re]) => m === method && re.test(path));

/** Deny by default: a signed-in user is needed for every /api path that is not public or a service endpoint. */
export const requireUser: MiddlewareHandler<AppEnv> = async (c, next) => {
  const path = c.req.path;
  if (!path.startsWith("/api/") || path.startsWith(SERVICE) || isPublic(c.req.method, path)) {
    return next();
  }
  if (!signedInUser(c)) throw unauthorized();
  await next();
};
