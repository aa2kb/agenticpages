import { OpenAPIHono } from "@hono/zod-openapi";
import { HttpError } from "./lib/errors";
import { createDb } from "./lib/db";
import type { AppEnv } from "./types";

/** Header on the "not mine" 404: Void serves the request itself (middleware/01.hosts.ts). */
export const FALLTHROUGH_HEADER = "x-ap-fallthrough";

export const apiError = (code: string, message: string) => ({ error: { code, message } });

export function createApi() {
  const api = new OpenAPIHono<AppEnv>({
    defaultHook: (result, c) => {
      if (!result.success) {
        const issue = result.error.issues[0];
        return c.json(apiError("invalid_request", `${issue?.path.join(".") || "request"}: ${issue?.message ?? "invalid"}`), 400);
      }
    },
  });

  api.use("*", async (c, next) => {
    c.set("db", createDb(c.env.DB));
    await next();
  });

  api.get("/api/health", async (c) => {
    let database = false;
    try {
      await c.env.DB.prepare("select 1").first();
      database = true;
    } catch {
      database = false;
    }
    return c.json({ status: database ? "ok" : "degraded", database }, database ? 200 : 503);
  });

  api.notFound((c) => (c.req.path.startsWith("/api/") ? c.json(apiError("not_found", "No such endpoint"), 404) : c.body(null, 404, { [FALLTHROUGH_HEADER]: "1" })));
  api.onError((err, c) => {
    if (err instanceof HttpError) return c.json(apiError(err.code, err.message), err.status);
    console.error("unhandled", err);
    return c.json(apiError("internal_error", "Something went wrong"), 500);
  });
  return api;
}
