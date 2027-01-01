/**
 * Routes each request by exact hostname before Void's pages (docs/architecture.md). voidPlugin() ignores a custom
 * Worker entry, so this middleware hands the paths the API owns to the Hono app in backend/lib/.
 */
import { defineMiddleware } from "void";

import { handleRequest } from "../lib/handle";
import { withDatabase } from "../lib/helpers/db";

export default defineMiddleware(async (c, next) => {
  const response = await withDatabase(c.env, async (env) =>
    handleRequest(c.req.raw, env, c.executionCtx),
  );
  if (!response) await next();
  return response ?? undefined;
});
