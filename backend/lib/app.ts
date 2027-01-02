/**
 * The API app: request ids, error contract, body limit, CORS, auth, rate limits, idempotency, routes and the
 * OpenAPI document. Conventions: docs/features/api-conventions.md.
 */
import { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";

import { apiError } from "./helpers/api-error";
import { errorResponse } from "./helpers/error-response";
import { FALLTHROUGH_HEADER } from "./helpers/fallthrough-header";
import { listAllowedMethods } from "./helpers/list-allowed-methods";
import { listOperations } from "./helpers/list-operations";
import { logFailure } from "./helpers/log-failure";
import { defineOp, jsonResponse, z } from "./helpers/openapi";
import { limits, limitRequest } from "./helpers/ratelimit";
import { maintenance, paused, safeMethod } from "./helpers/read-only";
import { apiCors } from "./middleware/api-cors";
import { authenticate, requireUser } from "./middleware/auth";
import { idempotency } from "./middleware/idempotency";
import { limitJsonBody } from "./middleware/limit-json-body";
import { traceRequest } from "./middleware/trace-request";
import { completeDocument } from "./openapi/complete-document";
import { registerRoutes } from "./routes";
import type { AppEnv, Variables } from "./types";

/** The API's version (OpenAPI `info.version`). Breaking changes get a new major version and a new path. */
export const API_VERSION = "1.0.0";

const healthOp = defineOp({
  method: "get",
  path: "/api/health",
  operationId: "getHealth",
  summary: "Is the API up",
  description:
    "Cheap check for monitors and `agenticpages doctor`: the API answers and the database responds. 503 when the database does not.",
  tags: ["System"],
  access: "public",
  noCli: "`agenticpages doctor` calls it as one of its checks.",
  responses: {
    200: jsonResponse(
      z
        .object({
          status: z.enum(["ok", "degraded"]).openapi({ example: "ok" }),
          database: z.boolean().openapi({ example: true }),
          version: z.string().openapi({
            example: "1722915",
            description:
              "Git commit of the deployed build, or the API version when it is not known.",
          }),
          apiVersion: z.string().openapi({ example: API_VERSION }),
        })
        .openapi("Health"),
    ),
    503: jsonResponse(
      z.object({
        status: z.literal("degraded"),
        database: z.literal(false),
        version: z.string(),
        apiVersion: z.string(),
      }),
      "The database does not respond",
    ),
  },
});

const MAX_ISSUES = 50;
function installApiMiddleware(api: OpenAPIHono<AppEnv>): void {
  api.use("*", traceRequest);
  api.use("/api/*", apiCors);
  api.use("/api/*", async (c, next) => {
    if (paused(c.env) && !safeMethod(c.req.method)) throw maintenance();
    await next();
  });
  api.use("/api/*", limitJsonBody);
  // Unknown endpoints answer 404 (and known paths with the wrong method 405) before any key check, so callers learn
  // that a path does not exist rather than being told to sign in. The OpenAPI document is public anyway.
  api.use("/api/*", async (c, next) => {
    if (c.req.method === "OPTIONS") return next();
    const allow = listAllowedMethods(listOperations(api), c.req.path);
    if (allow.length === 0) return c.json(apiError("not_found", "No such endpoint"), 404);
    if (!allow.includes(c.req.method)) {
      return c.json(
        apiError(
          "method_not_allowed",
          `${c.req.method} is not allowed here. Use ${allow.join(", ")}`,
        ),
        405,
        { Allow: allow.join(", ") },
      );
    }
    return next();
  });
  api.use("/api/*", authenticate);
  api.use("/api/*", requireUser);
  // A generous limit per API key or console session, across every endpoint.
  api.use("/api/*", async (c: Context<AppEnv>, next) => {
    // Public routes can reach this point without a session.
    const requestVariables: Partial<Variables> = c.var;
    const user = requestVariables.user;
    if (user && c.req.method !== "OPTIONS") {
      const apiKey = c.get("apiKey");
      const who = apiKey ? `k:${apiKey.id}` : `u:${user.id}`;
      await limitRequest(c, `api:${who}`, limits.api);
    }
    await next();
  });
  api.use("/api/*", idempotency);
}
function registerHealth(api: OpenAPIHono<AppEnv>): void {
  api.openapi(healthOp, async (c) => {
    c.header("X-AP-Read-Only", paused(c.env) ? "1" : "0");
    c.header("Cache-Control", "no-store");
    let database = false;
    try {
      const result = await c.env.DB.query("SELECT 1 AS ok FROM users LIMIT 0");
      database = result.rowCount === 0;
    } catch (error) {
      logFailure("health.database")(error);
    }
    const revision = c.env.GIT_SHA?.trim() ?? "";
    const version = revision.length > 0 ? revision : API_VERSION;
    return database
      ? c.json({ status: "ok" as const, database: true, version, apiVersion: API_VERSION }, 200)
      : c.json(
          {
            status: "degraded" as const,
            database: false as const,
            version,
            apiVersion: API_VERSION,
          },
          503,
        );
  });
}
function registerApiDocs(api: OpenAPIHono<AppEnv>): void {
  api.get("/api/openapi.json", (c) => {
    const base = c.env.PUBLIC_URL.replace(/\/$/, "");
    const doc = api.getOpenAPI31Document({
      openapi: "3.1.0",
      info: {
        title: "AgenticPages API",
        version: API_VERSION,
        description:
          "Publish static sites from AI agents and people. Every operation has a matching `agenticpages` CLI command. " +
          'Errors are `{"error":{"code","message","requestId"}}`; creates accept `Idempotency-Key`; limits are reported in `X-RateLimit-*` headers. ' +
          `Conventions: [REST API guide](${base}/docs/api).`,
        license: { name: "MIT", url: "https://github.com/aa2kb/agenticpages/blob/main/LICENSE" },
        contact: { name: "AgenticPages", url: base },
      },
      servers: [{ url: base, description: "Production" }],
      externalDocs: { url: `${base}/docs`, description: "Guides and the CLI reference" },
    });
    return c.json(completeDocument(doc, base));
  });
  api.openAPIRegistry.registerComponent("securitySchemes", "apiKey", {
    type: "http",
    scheme: "bearer",
    description: "An API key (`ap_...`). Also accepted as the `x-api-key` header.",
  });
  api.openAPIRegistry.registerComponent("securitySchemes", "session", {
    type: "apiKey",
    in: "cookie",
    name: "__Host-ap_session",
    description: "Console session cookie (browser only).",
  });
  api.openAPIRegistry.registerComponent("securitySchemes", "serviceToken", {
    type: "http",
    scheme: "bearer",
    description: "Service token for scheduled jobs.",
  });
}
function installApiErrors(api: OpenAPIHono<AppEnv>): void {
  api.notFound((c) => {
    if (!c.req.path.startsWith("/api/")) return c.body(null, 404, { [FALLTHROUGH_HEADER]: "1" });
    const allow = listAllowedMethods(listOperations(api), c.req.path);
    if (allow.length > 0 && !allow.includes(c.req.method)) {
      return c.json(
        apiError(
          "method_not_allowed",
          `${c.req.method} is not allowed here. Use ${allow.join(", ")}`,
        ),
        405,
        { Allow: allow.join(", ") },
      );
    }
    return c.json(apiError("not_found", "No such endpoint"), 404);
  });
  api.onError(errorResponse);
}

/** Build the API with request checks, route handlers and its public specification. */
export function createApi(): OpenAPIHono<AppEnv> {
  const api = new OpenAPIHono<AppEnv>({
    defaultHook: (result, c) => {
      if (result.success) return;
      const details = result.error.issues
        .slice(0, MAX_ISSUES)
        .map((i) => ({ path: i.path.map(String).join(".") || "request", message: i.message }));
      const first = details[0];
      return c.json(
        apiError("invalid_request", `${first?.path ?? "request"}: ${first?.message ?? "invalid"}`, {
          details,
        }),
        400,
      );
    },
  });

  installApiMiddleware(api);
  registerHealth(api);
  registerRoutes(api);

  registerApiDocs(api);
  installApiErrors(api);
  return api;
}
