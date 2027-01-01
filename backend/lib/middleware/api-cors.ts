import type { MiddlewareHandler } from "hono";
import { cors } from "hono/cors";

import { REQUEST_ID_HEADER } from "../helpers/request-id-header";
import type { AppEnv } from "../types";
import { IDEMPOTENCY_HEADER, REPLAYED_HEADER } from "./idempotency";

/** Tells the landing page whether this browser has a console session (lib/routes/session.ts). */
const SESSION_STATUS_PATH = "/api/session/status";

const anyOriginCors: MiddlewareHandler<AppEnv> = cors({
  origin: "*",
  allowHeaders: [
    "authorization",
    "x-api-key",
    "content-type",
    REQUEST_ID_HEADER,
    IDEMPOTENCY_HEADER.toLowerCase(),
  ],
  allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  exposeHeaders: [
    REQUEST_ID_HEADER,
    "retry-after",
    "x-ratelimit-limit",
    "x-ratelimit-remaining",
    "x-ratelimit-reset",
    REPLAYED_HEADER.toLowerCase(),
  ],
  maxAge: 86_400,
});

const statusCors: MiddlewareHandler<AppEnv> = async (c, next) =>
  cors({
    origin: new URL(c.env.PUBLIC_URL).origin,
    credentials: true,
    allowMethods: ["GET"],
    maxAge: 600,
  })(c, next);

/**
 * Keys work from any origin; cookies never do (no credentials), so a page elsewhere can't ride a console session.
 * One exception: the landing page (PUBLIC_URL, exact origin) may read GET /api/session/status with credentials,
 * which only says signed in or not (docs/decisions/auth-session.md).
 */
export const apiCors: MiddlewareHandler<AppEnv> = async (c, next) =>
  c.req.path === SESSION_STATUS_PATH ? statusCors(c, next) : anyOriginCors(c, next);
