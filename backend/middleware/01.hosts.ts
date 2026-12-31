import { paused } from "../lib/helpers/read-only";
import { readDatabase } from "../lib/helpers/db";
import type { Bindings } from "../lib/types";
/**
 * Routes each request by exact hostname before Void's pages (docs/architecture.md). voidPlugin() ignores a custom
 * Worker entry, so this middleware hands the paths the API owns to the Hono app in backend/lib/.
 */
import { defineMiddleware } from "void";
import { handleRequest } from "../lib/handle";

export default defineMiddleware(async (c, next) => {
  const env = c.env as unknown as Bindings;
  const response = await handleRequest(c.req.raw, paused(env) ? { ...env, DB: readDatabase(env.DB) } : env, c.executionCtx);
  if (response) return response;
  await next();
});
