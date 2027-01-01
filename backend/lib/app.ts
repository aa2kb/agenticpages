/**
 * The API app: request ids, error contract, body limit, CORS, auth, rate limits, idempotency, routes and the
 * OpenAPI document. Conventions: docs/features/api-conventions.md.
 */
import { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { HTTPException } from "hono/http-exception";

import { createDb } from "./helpers/db";
import { HttpError, codeForStatus } from "./helpers/errors";
import type { ErrorDetail } from "./helpers/errors";
import { randomId } from "./helpers/ids";
import { OPERATIONS, defineOp, jsonResponse, z } from "./helpers/openapi";
import { enrichOpenApi } from "./helpers/openapi-doc";
import { GLOBAL_LIMIT_PER_MINUTE, limitRequest } from "./helpers/ratelimit";
import { maintenance, paused, safeMethod } from "./helpers/read-only";
import { authenticate, requireUser } from "./middleware/auth";
import { IDEMPOTENCY_HEADER, REPLAYED_HEADER, idempotency } from "./middleware/idempotency";
import { registerRoutes } from "./routes";
import type { AppEnv } from "./types";

/** Header on the "not mine" 404: Void serves the request itself (middleware/01.hosts.ts). */
export const FALLTHROUGH_HEADER = "x-ap-fallthrough";
export const REQUEST_ID_HEADER = "x-request-id";
/** The API's version (OpenAPI `info.version`). Breaking changes get a new major version and a new path. */
export const API_VERSION = "1.0.0";
/** Largest JSON body. File bytes go through the upload and file endpoints, which have their own limits. */
export const MAX_JSON_BODY_BYTES = 5 * 1024 * 1024;

const VALID_REQUEST_ID = /^[A-Za-z0-9._:-]{8,128}$/;
const UPLOAD_PATHS = [
  /^\/api\/sites\/[^/]+\/versions\/[^/]+\/upload$/,
  /^\/api\/sites\/[^/]+\/versions\/[^/]+\/files\/.+$/,
];
/** Tells the landing page whether this browser has a console session (lib/routes/session.ts). */
export const SESSION_STATUS_PATH = "/api/session/status";

export const apiError = (
  code: string,
  message: string,
  extra: { details?: ErrorDetail[]; requestId?: string } = {},
) => ({
  error: {
    code,
    message,
    ...(extra.details ? { details: extra.details } : {}),
    ...(extra.requestId ? { requestId: extra.requestId } : {}),
  },
});

/** Methods each documented path answers, for 405 and `Allow`. */
function allowedMethods(path: string): string[] {
  const methods = new Set<string>();
  for (const op of [...OPERATIONS, { method: "get", path: "/api/openapi.json" }]) {
    const re = new RegExp(
      `^${op.path
        .replaceAll(/[.*+?^$()|[\]\\]/g, String.raw`\$&`)
        .replace(/\\?\{path\\?\}$/, ".+")
        .replaceAll(/\\?\{[^}]+\\?\}/g, "[^/]+")}$`,
    );
    if (re.test(path)) methods.add(op.method.toUpperCase());
  }
  if (methods.has("GET")) methods.add("HEAD");
  return [...methods];
}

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

export function createApi() {
  const api = new OpenAPIHono<AppEnv>({
    defaultHook: (result, c) => {
      if (!result.success) {
        const issues = result.error.issues;
        const details = issues
          .slice(0, 50)
          .map((i) => ({ path: i.path.map(String).join(".") || "request", message: i.message }));
        const first = details[0];
        return c.json(
          apiError(
            "invalid_request",
            `${first?.path ?? "request"}: ${first?.message ?? "invalid"}`,
            { details },
          ),
          400,
        );
      }
    },
  });

  // Request id, database, and the shared response headers. Error bodies get `error.requestId`.
  api.use("*", async (c, next) => {
    const started = performance.now();
    const given = c.req.header(REQUEST_ID_HEADER);
    c.set("requestId", given && VALID_REQUEST_ID.test(given) ? given : `req_${randomId(20)}`);
    c.set("db", createDb(c.env.DB));
    await next();
    c.header("X-Content-Type-Options", "nosniff");
    if (!c.req.path.startsWith("/api/") || c.res.headers.has(FALLTHROUGH_HEADER)) return;
    c.header(REQUEST_ID_HEADER, c.get("requestId"));
    c.header("Server-Timing", `api;dur=${(performance.now() - started).toFixed(1)}`);
    if (c.res.status >= 400 && c.res.headers.get("content-type")?.includes("application/json")) {
      const body = (await c.res
        .clone()
        .json()
        .catch(() => null)) as { error?: Record<string, unknown> } | null;
      if (body?.error && typeof body.error === "object" && !body.error.requestId) {
        body.error.requestId = c.get("requestId");
        const headers = new Headers(c.res.headers);
        headers.delete("content-length");
        const status = c.res.status;
        c.res = undefined;
        c.res = new Response(JSON.stringify(body), { status, headers });
      }
    }
  });
  // Keys work from any origin; cookies never do (no credentials), so a page elsewhere can't ride a console session.
  // One exception: the landing page (PUBLIC_URL, exact origin) may read GET /api/session/status with credentials,
  // which only says signed in or not (docs/decisions/auth-session.md).
  const statusCors = cors({
    origin: (origin, c) =>
      origin === new URL((c.env as AppEnv["Bindings"]).PUBLIC_URL).origin ? origin : null,
    credentials: true,
    allowMethods: ["GET"],
    maxAge: 600,
  });
  const anyOriginCors = cors({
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
  api.use("/api/*", (c, next) =>
    c.req.path === SESSION_STATUS_PATH ? statusCors(c, next) : anyOriginCors(c, next),
  );
  api.use("/api/*", async (c, next) => {
    if (paused(c.env) && !safeMethod(c.req.method)) throw maintenance();
    await next();
  });
  // One cap for every JSON body (the upload endpoints read and limit their own bodies).
  const limitBody = bodyLimit({
    maxSize: MAX_JSON_BODY_BYTES,
    onError: () => {
      throw new HttpError(
        413,
        "payload_too_large",
        `The request body is larger than ${MAX_JSON_BODY_BYTES / 1024 / 1024} MB`,
      );
    },
  });
  api.use("/api/*", (c, next) =>
    UPLOAD_PATHS.some((re) => re.test(c.req.path)) ? next() : limitBody(c, next),
  );
  // Unknown endpoints answer 404 (and known paths with the wrong method 405) before any key check, so callers learn
  // that a path does not exist rather than being told to sign in. The OpenAPI document is public anyway.
  api.use("/api/*", async (c, next) => {
    if (c.req.method === "OPTIONS") return next();
    const allow = allowedMethods(c.req.path);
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
  api.use("/api/*", async (c, next) => {
    const user = c.get("user");
    if (user && c.req.method !== "OPTIONS") {
      const who = c.get("apiKey") ? `k:${c.get("apiKey")!.id}` : `u:${user.id}`;
      await limitRequest(
        c,
        `api:${who}`,
        GLOBAL_LIMIT_PER_MINUTE,
        60_000,
        "Too many requests. Slow down and try again after Retry-After seconds",
      );
    }
    await next();
  });
  api.use("/api/*", idempotency);

  api.openapi(healthOp, async (c) => {
    c.header("X-AP-Read-Only", paused(c.env) ? "1" : "0");
    c.header("Cache-Control", "no-store");
    let database = false;
    try {
      database = (await c.env.DB.query("SELECT 1 AS ok FROM users LIMIT 0")).rowCount === 0;
    } catch {
      database = false;
    }
    const version = c.env.GIT_SHA?.trim() || API_VERSION;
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

  registerRoutes(api);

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
          `Conventions: ${base}/docs/api-conventions.`,
        license: { name: "MIT", url: "https://github.com/aa2kb/agenticpages/blob/main/LICENSE" },
        contact: { name: "AgenticPages", url: base },
      },
      servers: [{ url: base, description: "Production" }],
      externalDocs: { url: `${base}/docs`, description: "Guides and the CLI reference" },
    });
    return c.json(enrichOpenApi(doc as unknown as Record<string, any>, base));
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

  api.notFound((c) => {
    if (!c.req.path.startsWith("/api/")) return c.body(null, 404, { [FALLTHROUGH_HEADER]: "1" });
    const allow = allowedMethods(c.req.path);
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
  api.onError((err, c) => errorResponse(err, c));
  return api;
}

/** Every thrown error becomes `{ error: { code, message } }`. Unknown errors are logged with the request id, never with headers or bodies. */
function errorResponse(err: Error, c: Context<AppEnv>) {
  if (err instanceof HttpError) {
    return c.json(
      apiError(err.code, err.message, { details: err.details }),
      err.status,
      err.headers,
    );
  }
  if (err instanceof HTTPException) {
    const status = err.status;
    const malformed = status === 400 && /json/i.test(err.message);
    const code = malformed ? "invalid_json" : codeForStatus(status);
    const message = malformed
      ? "The request body is not valid JSON"
      : err.message || (status === 413 ? "The request body is too large" : "Invalid request");
    return c.json(apiError(code, message), status as 400);
  }
  // Drizzle errors may include bound parameters. Never write values or SQL to Worker logs.
  const dbError =
    err.name === "DrizzleQueryError" ||
    err.message.startsWith("Failed query:") ||
    "severity" in err;
  console.error(
    JSON.stringify({
      level: "error",
      requestId: c.get("requestId"),
      method: c.req.method,
      path: c.req.path,
      error: err.name,
      message: dbError ? "Database request failed" : err.message,
      stack: dbError ? undefined : err.stack?.split("\n").slice(0, 6).join("\n"),
    }),
  );
  return c.json(apiError("internal_error", "Something went wrong"), 500);
}
