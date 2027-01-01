import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context, Handler } from "hono";
import { cors } from "hono/cors";

import { buildLlmsFull } from "../../agent/build-llms-full";
import { buildRpcError } from "../../agent/build-rpc-error";
import { createCatalogReader } from "../../agent/create-catalog-reader";
import { createMcpHandler } from "../../agent/create-mcp-handler";
import { buildLlmsTxt } from "../../agent/llms";
import { MCP_HEADERS } from "../../agent/mcp-headers";
import { buildSkill } from "../../agent/skill";
import { urlsFromEnv } from "../../agent/urls";
import { listOperations } from "../../helpers/list-operations";
import { serveOperation } from "../../helpers/serve-operation";
import type { AppEnv } from "../../types";
import { llmsFull, llmsTxt, skillMd, wellKnownSkill } from "./guide-operations";
import { mcpPost } from "./mcp-operation";
import { registerCliFiles } from "./register-cli-files";
import { serveText } from "./serve-text";

const MCP_CORS: Parameters<typeof cors>[0] = {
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
};

const serveSkill = serveText("text/markdown", (c) => buildSkill(urlsFromEnv(c.env)));

/** No server-initiated stream and no sessions: GET and DELETE are not offered. */
const refuseMethod: Handler<AppEnv> = (c: Context<AppEnv>) => {
  const text = "This MCP server only accepts POST. It keeps no sessions and sends no stream";
  const headers = { ...MCP_HEADERS, allow: "POST, OPTIONS" };
  return c.json(buildRpcError(null, "invalidRequest", text), 405, headers);
};

/**
 * Registers the agent access: llms.txt, the agent skill, the CLI install files and the MCP server.
 * Docs: docs/features/agent-access.md
 */
export function registerAgent(api: OpenAPIHono<AppEnv>): void {
  const readCatalog = createCatalogReader(api);
  api.use("/mcp", cors(MCP_CORS));
  const serveGuide = serveText("text/plain", (c) => buildLlmsTxt(urlsFromEnv(c.env)));
  const serveFullGuide = serveText("text/plain", async (c) => {
    const { doc } = await readCatalog(c);
    return buildLlmsFull(urlsFromEnv(c.env), doc, listOperations(api));
  });
  serveOperation(api, llmsTxt, serveGuide);
  serveOperation(api, llmsFull, serveFullGuide);
  serveOperation(api, skillMd, serveSkill);
  serveOperation(api, wellKnownSkill, serveSkill);
  registerCliFiles(api);
  serveOperation(api, mcpPost, createMcpHandler(api, readCatalog));
  api.get("/mcp", refuseMethod);
  api.delete("/mcp", refuseMethod);
}
