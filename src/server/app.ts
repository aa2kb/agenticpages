import { OpenAPIHono } from "@hono/zod-openapi";
import { cors } from "hono/cors";
import { HttpError } from "./lib/errors";
import { createDb } from "./lib/db";
import { authenticate, requireUser } from "./middleware/auth";
import { registerRoutes } from "./routes";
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
    c.header("X-Content-Type-Options", "nosniff");
  });
  // Keys work from any origin; cookies never do (no credentials), so a page elsewhere can't ride a console session.
  api.use("/api/*", cors({ origin: "*", allowHeaders: ["authorization", "x-api-key", "content-type"], allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"], maxAge: 86400 }));
  api.use("/api/*", authenticate);
  api.use("/api/*", requireUser);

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

  registerRoutes(api);

  api.doc31("/api/openapi.json", (c) => ({
    openapi: "3.1.0",
    info: {
      title: "AgenticPages API",
      version: "1.0.0",
      description: "Publish static sites from AI agents and people. Every operation has a matching `agenticpages` CLI command.",
    },
    servers: [{ url: c.env.PUBLIC_URL }],
  }));
  api.openAPIRegistry.registerComponent("securitySchemes", "apiKey", { type: "http", scheme: "bearer", description: "An API key (`ap_...`). Also accepted as the `x-api-key` header." });
  api.openAPIRegistry.registerComponent("securitySchemes", "session", { type: "apiKey", in: "cookie", name: "__Host-ap_session", description: "Console session cookie (browser only)." });
  api.openAPIRegistry.registerComponent("securitySchemes", "serviceToken", { type: "http", scheme: "bearer", description: "Service token for scheduled jobs." });

  api.notFound((c) => (c.req.path.startsWith("/api/") ? c.json(apiError("not_found", "No such endpoint"), 404) : c.body(null, 404, { [FALLTHROUGH_HEADER]: "1" })));
  api.onError((err, c) => {
    if (err instanceof HttpError) return c.json(apiError(err.code, err.message), err.status);
    console.error("unhandled", err);
    return c.json(apiError("internal_error", "Something went wrong"), 500);
  });
  return api;
}
