/**
 * Agent access: llms.txt, the agent skill, the MCP server and the CLI install files.
 * Docs: docs/features/agent-access.md
 */
import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { cors } from "hono/cors";

import { COMPOSITE_TOOLS } from "../agent/composite";
import { buildInstallScript, CLI_ASSETS } from "../agent/install";
import type { CliAsset } from "../agent/install";
import { buildLlmsFull, buildLlmsTxt } from "../agent/llms";
import { ERR, handleMessage, MCP_MAX_BODY_BYTES, MCP_PROTOCOLS } from "../agent/mcp";
import type { McpContext, RpcResponse } from "../agent/mcp";
import { buildSkill } from "../agent/skill";
import { toolsFromOpenApi } from "../agent/tools";
import type { ApiCall, Tool } from "../agent/tools";
import { urlsFromEnv } from "../agent/urls";
import { defineOp, jsonResponse, OPERATIONS, z } from "../helpers/openapi";
import { message as readOnlyMessage, paused, retry } from "../helpers/read-only";
import type { AppEnv } from "../types";

type Ctx = Context<AppEnv>;

/** How long llms.txt, the skill and the install files are cached. */
export const TEXT_CACHE_SECONDS = 300;
const SHORT_CACHE = `public, max-age=${TEXT_CACHE_SECONDS}`;
const SKILL_TAG = "Agents";

const textResponse = (
  description: string,
  type: "text/plain" | "text/markdown" | "text/x-shellscript" | "text/javascript",
) => ({
  description,
  content: { [type]: { schema: z.string() } },
});

const notAvailable = z.object({ error: z.object({ code: z.string(), message: z.string() }) });

const llmsTxt = defineOp({
  method: "get",
  path: "/llms.txt",
  operationId: "getLlmsTxt",
  summary: "Short guide for AI agents (llms.txt)",
  description:
    "Plain text in the llmstxt.org format: what AgenticPages is, how to get a key, the shortest way to publish, and links.",
  tags: [SKILL_TAG],
  access: "public",
  noCli: "A static text page for agents. The same guidance is in `agenticpages skill`.",
  responses: { 200: textResponse("llms.txt", "text/plain") },
});

const llmsFull = defineOp({
  method: "get",
  path: "/llms-full.txt",
  operationId: "getLlmsFullTxt",
  summary: "Full guide for AI agents (llms-full.txt)",
  description:
    "The whole API as plain text: every operation with its CLI command, parameters and body fields. Generated from the OpenAPI document.",
  tags: [SKILL_TAG],
  access: "public",
  noCli:
    "A static text page for agents. The CLI shows the same operations with `agenticpages --help`.",
  responses: { 200: textResponse("llms-full.txt", "text/plain") },
});

const skillOp = (path: string, operationId: string) =>
  defineOp({
    method: "get",
    path,
    operationId,
    summary: "Agent skill for AgenticPages",
    description:
      "A skill file (Markdown with frontmatter) that teaches an AI agent to publish and manage sites. Save it as `SKILL.md` in a skills folder.",
    tags: [SKILL_TAG],
    access: "public",
    noCli: "`agenticpages skill` prints the same text.",
    responses: { 200: textResponse("The skill file", "text/markdown") },
  });
const skillMd = skillOp("/skill.md", "getSkill");
const wellKnownSkill = skillOp("/.well-known/skill.md", "getWellKnownSkill");

const installSh = defineOp({
  method: "get",
  path: "/install.sh",
  operationId: "getInstallScript",
  summary: "Install the CLI",
  description:
    "A small shell script that downloads the `agenticpages` CLI into `~/.agenticpages/bin`. Run it with `curl -fsSL <url>/install.sh | sh`. It needs Node 20 or newer and never uses sudo.",
  tags: [SKILL_TAG],
  access: "public",
  noCli: "This is the CLI's installer.",
  responses: { 200: textResponse("A POSIX shell script", "text/x-shellscript") },
});

const cliBundle = defineOp({
  method: "get",
  path: "/cli/agenticpages.mjs",
  operationId: "getCliBundle",
  summary: "The CLI as one JavaScript file",
  description:
    "The whole `agenticpages` CLI in a single ES module. Run it with `node agenticpages.mjs`.",
  tags: [SKILL_TAG],
  access: "public",
  noCli: "This is the CLI itself.",
  responses: {
    200: textResponse("The CLI bundle", "text/javascript"),
    404: jsonResponse(notAvailable, "The CLI file is not part of this deployment"),
  },
});

const cliListing = defineOp({
  method: "get",
  path: "/cli",
  operationId: "listCliFiles",
  summary: "List the CLI install files",
  tags: [SKILL_TAG],
  access: "public",
  noCli: "This lists the CLI's own install files.",
  responses: {
    200: jsonResponse(
      z.object({
        install: z.string(),
        files: z.array(z.object({ name: z.string(), url: z.string(), available: z.boolean() })),
      }),
    ),
  },
});

const mcpPost = defineOp({
  method: "post",
  path: "/mcp",
  operationId: "mcpRequest",
  summary: "MCP server (Streamable HTTP, stateless)",
  description:
    "A Model Context Protocol server. Send JSON-RPC 2.0 messages (`initialize`, `ping`, `tools/list`, `tools/call`) as a POST with a JSON body, and an API key as `Authorization: Bearer ap_...`. " +
    "`tools/list` works without a key. Each tool is one API operation (same permissions and errors), plus `publish_site`, `list_sites`, `get_site`, `rollback_site`, `set_site_access` and `add_domain`. " +
    "The answer is a JSON-RPC response; notifications get `202`. A key that is not valid gets `401` with `WWW-Authenticate: Bearer`.",
  tags: [SKILL_TAG],
  access: "public",
  noCli: "A protocol endpoint for AI clients. Every tool it offers is a CLI command already.",
  responses: {
    200: jsonResponse(z.record(z.string(), z.unknown()), "A JSON-RPC response"),
    202: { description: "The message was a notification; there is no answer" },
    401: jsonResponse(z.record(z.string(), z.unknown()), "The API key is not valid"),
  },
});

// ---- helpers ----

const executionCtx = (c: Ctx): Parameters<OpenAPIHono<AppEnv>["fetch"]>[2] => {
  try {
    return c.executionCtx;
  } catch {
    return undefined;
  }
};

const textHeaders = (type: string) => ({
  "content-type": `${type}; charset=utf-8`,
  "cache-control": SHORT_CACHE,
  "access-control-allow-origin": "*",
  "x-content-type-options": "nosniff",
});

const parseBody = async (res: Response) => {
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
};

/** An in-process API call that carries the caller's key. Same pipeline as a real request. */
function makeCall(api: OpenAPIHono<AppEnv>, c: Ctx, key: string): ApiCall {
  return async ({ method, path, query, json, body, headers }) => {
    const url = new URL(path, c.env.APP_URL);
    for (const [k, v] of Object.entries(query ?? {})) {
      if (v !== undefined && v !== null) {
        url.searchParams.set(k, Array.isArray(v) ? v.join(",") : String(v));
      }
    }
    const h = new Headers(headers);
    h.set("authorization", `Bearer ${key}`);
    let payload = body;
    if (json !== undefined) {
      h.set("content-type", "application/json");
      payload = JSON.stringify(json);
    }
    const res = await api.fetch(
      new Request(url, {
        method,
        headers: h,
        body: method === "GET" || method === "HEAD" ? null : (payload ?? null),
      }),
      c.env,
      executionCtx(c),
    );
    return { status: res.status, data: await parseBody(res) };
  };
}

type OpenApiDocument = Parameters<typeof toolsFromOpenApi>[0] & Parameters<typeof buildLlmsFull>[1];
type Catalog = { doc: OpenApiDocument; tools: Tool[] };
const catalogs = new WeakMap<object, Promise<Catalog>>();

/** The OpenAPI document and the MCP tools made from it. Built once per Worker instance. */
function catalog(api: OpenAPIHono<AppEnv>, c: Ctx): Promise<Catalog> {
  let cached = catalogs.get(api);
  if (!cached) {
    cached = (async () => {
      const res = await api.fetch(
        new Request(new URL("/api/openapi.json", c.env.APP_URL)),
        c.env,
        executionCtx(c),
      );
      if (!res.ok) throw new Error(`openapi.json answered ${res.status}`);
      const doc = (await res.json()) as OpenApiDocument;
      const mine = new Set(COMPOSITE_TOOLS.map((t) => t.name));
      return {
        doc,
        tools: [...COMPOSITE_TOOLS, ...toolsFromOpenApi(doc).filter((t) => !mine.has(t.name))],
      };
    })();
    cached.catch(() => catalogs.delete(api));
    catalogs.set(api, cached);
  }
  return cached;
}

/** The file from the static assets, or null when this deployment has none (a missing file may come back as an HTML page). */
async function fetchAsset(c: Ctx, asset: CliAsset): Promise<Response | null> {
  try {
    const res = await c.env.ASSETS.fetch(
      new Request(new URL(asset.assetPath, "https://assets.invalid")),
    );
    if (!res.ok || (res.headers.get("content-type") ?? "").startsWith("text/html")) {
      await res.body?.cancel();
      return null;
    }
    return res;
  } catch {
    return null;
  }
}

const fileResponse = (res: Response, type: string) =>
  new Response(res.body, { status: 200, headers: textHeaders(type.split(";")[0]!) });

const bearerKey = (c: Ctx): string | null => {
  const auth = c.req.header("authorization");
  const fromBearer = auth && /^bearer\s/i.test(auth) ? auth.slice(7).trim() : "";
  return fromBearer || c.req.header("x-api-key")?.trim() || null;
};

const rpcFailure = (code: number, message: string): RpcResponse => ({
  jsonrpc: "2.0",
  id: null,
  error: { code, message },
});
const MCP_HEADERS = { "cache-control": "no-store" };

export function registerAgent(api: OpenAPIHono<AppEnv>) {
  api.use(
    "/mcp",
    cors({
      origin: "*",
      allowHeaders: [
        "authorization",
        "x-api-key",
        "content-type",
        "accept",
        "mcp-protocol-version",
        "mcp-session-id",
      ],
      allowMethods: ["POST", "GET", "DELETE", "OPTIONS"],
      exposeHeaders: ["WWW-Authenticate"],
      maxAge: 86_400,
    }),
  );

  const text = (handler: (c: Ctx) => Promise<string> | string, type: string) => async (c: Ctx) =>
    new Response(await handler(c), { headers: textHeaders(type) });

  api.openapi(llmsTxt, text((c) => buildLlmsTxt(urlsFromEnv(c.env)), "text/plain") as never);
  api.openapi(
    llmsFull,
    text(
      async (c) => buildLlmsFull(urlsFromEnv(c.env), (await catalog(api, c)).doc, OPERATIONS),
      "text/plain",
    ) as never,
  );
  api.openapi(skillMd, text((c) => buildSkill(urlsFromEnv(c.env)), "text/markdown") as never);
  api.openapi(
    wellKnownSkill,
    text((c) => buildSkill(urlsFromEnv(c.env)), "text/markdown") as never,
  );

  api.openapi(installSh, (async (c: Ctx) => {
    const asset = CLI_ASSETS["install.sh"];
    const found = await fetchAsset(c, asset);
    if (found) return fileResponse(found, asset.contentType);
    return new Response(buildInstallScript(urlsFromEnv(c.env)), {
      headers: textHeaders("text/x-shellscript"),
    });
  }) as never);

  api.openapi(cliBundle, (async (c: Ctx) => {
    const asset = CLI_ASSETS["agenticpages.mjs"];
    const found = await fetchAsset(c, asset);
    if (found) return fileResponse(found, asset.contentType);
    return c.json(
      {
        error: {
          code: "cli_not_available",
          message:
            "This deployment has no CLI file yet. Use the API instead: see /api/openapi.json and /llms.txt",
        },
      },
      404,
    );
  }) as never);

  const listFiles = async (c: Ctx) => {
    const urls = urlsFromEnv(c.env);
    const files = await Promise.all(
      Object.entries(CLI_ASSETS).map(async ([name, asset]) => {
        const found = await fetchAsset(c, asset);
        await found?.body?.cancel();
        const path = name === "install.sh" ? "/install.sh" : `/cli/${name}`;
        // The install script always exists: there is a built-in copy.
        return {
          name,
          url: `${urls.publicUrl}${path}`,
          available: name === "install.sh" || found !== null,
        };
      }),
    );
    return c.json({ install: `curl -fsSL ${urls.publicUrl}/install.sh | sh`, files }, 200, {
      "cache-control": SHORT_CACHE,
    });
  };
  api.openapi(cliListing, listFiles as never);
  api.get("/cli/", listFiles); // the same listing with a trailing slash

  api.openapi(mcpPost, (async (c: Ctx) => {
    const version = c.req.header("mcp-protocol-version");
    if (version && !(MCP_PROTOCOLS as readonly string[]).includes(version)) {
      return c.json(
        rpcFailure(
          ERR.invalidRequest,
          `Unsupported MCP protocol version ${version}. Supported: ${MCP_PROTOCOLS.join(", ")}`,
        ),
        400,
        MCP_HEADERS,
      );
    }
    const declared = Number(c.req.header("content-length") ?? 0);
    if (declared > MCP_MAX_BODY_BYTES) {
      return c.json(rpcFailure(ERR.invalidRequest, "The request is too large"), 413, MCP_HEADERS);
    }
    const raw = await c.req.text();
    if (raw.length > MCP_MAX_BODY_BYTES) {
      return c.json(rpcFailure(ERR.invalidRequest, "The request is too large"), 413, MCP_HEADERS);
    }
    let message: unknown;
    try {
      message = JSON.parse(raw);
    } catch {
      return c.json(rpcFailure(ERR.parse, "The body is not valid JSON"), 400, MCP_HEADERS);
    }

    const urls = urlsFromEnv(c.env);
    const key = bearerKey(c);
    let call: ApiCall | null = null;
    if (key) {
      call = makeCall(api, c, key);
      // One cheap call tells a bad key apart from a good one before any tool runs.
      const me = await call({ method: "GET", path: "/api/me" });
      if (me.status === 401) {
        return c.json(
          rpcFailure(
            ERR.authRequired,
            `This API key is not valid or was revoked. Create one at ${urls.appUrl}/keys or run "agenticpages login"`,
          ),
          401,
          {
            ...MCP_HEADERS,
            "www-authenticate": `Bearer realm="agenticpages", resource_metadata="${urls.publicUrl}/llms.txt"`,
          },
        );
      }
    }

    let tools: Tool[];
    try {
      tools = (await catalog(api, c)).tools;
    } catch (error) {
      console.error("mcp catalog failed", error);
      tools = COMPOSITE_TOOLS;
    }
    if (paused(c.env)) {
      // Reject the entire batch before running even its first tool. The nested API also checks each method.
      const mutation = (Array.isArray(message) ? message : [message]).find(
        (item) =>
          item?.method === "tools/call" &&
          !tools.find((t) => t.name === item.params?.name)?.annotations?.readOnlyHint,
      );
      if (mutation) {
        const id =
          typeof mutation.id === "string" || typeof mutation.id === "number" ? mutation.id : null;
        return c.json(
          { jsonrpc: "2.0", id, error: { code: -32_003, message: readOnlyMessage } },
          503,
          { ...MCP_HEADERS, ...retry },
        );
      }
    }
    const ctx: McpContext = { tools, call, urls };

    if (Array.isArray(message)) {
      if (message.length === 0) {
        return c.json(
          rpcFailure(ERR.invalidRequest, "An empty batch is not valid"),
          400,
          MCP_HEADERS,
        );
      }
      const answers = (await Promise.all(message.map((m) => handleMessage(m, ctx)))).filter(
        (a): a is RpcResponse => a !== null,
      );
      return answers.length === 0
        ? c.body(null, 202, MCP_HEADERS)
        : c.json(answers, 200, MCP_HEADERS);
    }
    const answer = await handleMessage(message, ctx);
    return answer ? c.json(answer, 200, MCP_HEADERS) : c.body(null, 202, MCP_HEADERS);
  }) as never);

  // No server-initiated stream and no sessions: GET and DELETE are not offered.
  const notAllowed = (c: Ctx) =>
    c.json(
      rpcFailure(
        ERR.invalidRequest,
        "This MCP server only accepts POST. It keeps no sessions and sends no stream",
      ),
      405,
      { ...MCP_HEADERS, allow: "POST, OPTIONS" },
    );
  api.get("/mcp", notAllowed);
  api.delete("/mcp", notAllowed);
}
