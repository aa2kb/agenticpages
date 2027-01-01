import type { OpenAPIHono, RouteConfig } from "@hono/zod-openapi";
import type { Handler } from "hono";

import type { AppEnv } from "../types";

/**
 * Puts an operation in the API document and serves it, for answers that are text, a file or a protocol message.
 * Its path and input have no parameters that need a check. Use `api.openapi` for every other operation.
 */
export function serveOperation(
  api: OpenAPIHono<AppEnv>,
  operation: RouteConfig,
  handler: Handler<AppEnv>,
): void {
  api.openAPIRegistry.registerPath(operation);
  api.on(operation.method.toUpperCase(), operation.path, handler);
}
