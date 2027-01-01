import type { MiddlewareHandler } from "hono";

import { unauthorized } from "../helpers/errors";
import { timingSafeEqual } from "../helpers/hash";
import type { AppEnv } from "../types";

/** Cron and system endpoints: `Authorization: Bearer <SERVICE_ACCOUNT_API_TOKEN>`. */
export const requireService: MiddlewareHandler<AppEnv> = async (c, next) => {
  const expected = c.env.SERVICE_ACCOUNT_API_TOKEN;
  const given = c.req.header("authorization")?.replace(/^bearer\s+/i, "") ?? "";
  if (!expected || !timingSafeEqual(given, expected)) throw unauthorized("Service token required");
  await next();
};
