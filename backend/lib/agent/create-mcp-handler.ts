import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";

import { logFailure } from "../helpers/log-failure";
import { message as pausedMessage, paused, retry } from "../helpers/read-only";
import type { AppEnv } from "../types";
import { answerRpcMessage } from "./answer-rpc-message";
import { buildRpcError } from "./build-rpc-error";
import { COMPOSITE_TOOLS } from "./composite/composite-tools";
import { createApiCall } from "./create-api-call";
import type { CatalogReader } from "./create-catalog-reader";
import { findChangingCall } from "./find-changing-call";
import { MCP_HEADERS } from "./mcp-headers";
import { readApiKey } from "./read-api-key";
import { readMcpBody } from "./read-mcp-body";
import { readRpcId } from "./read-rpc-id";
import type { McpContext } from "./rpc-types";
import type { ApiCall, Tool } from "./tool-types";
import { urlsFromEnv } from "./urls";

const UNAUTHORIZED = 401;

/** One cheap call tells a bad key apart from a good one before any tool runs. */
async function isRefused(call: ApiCall): Promise<boolean> {
  const { status } = await call({ method: "GET", path: "/api/me" });
  return status === UNAUTHORIZED;
}

/** The tools, or only the hand-written ones when the API document cannot be read. */
async function readTools(c: Context<AppEnv>, readCatalog: CatalogReader): Promise<Tool[]> {
  try {
    const { tools } = await readCatalog(c);
    return tools;
  } catch (error) {
    logFailure("mcp.read_catalog")(error);
    return COMPOSITE_TOOLS;
  }
}

function refuseKey(c: Context<AppEnv>, { appUrl, publicUrl }: McpContext["urls"]): Response {
  const text = `This API key is not valid or was revoked. Create one at ${appUrl}/keys or run "agenticpages login"`;
  return c.json(buildRpcError(null, "authRequired", text), UNAUTHORIZED, {
    ...MCP_HEADERS,
    "www-authenticate": `Bearer realm="agenticpages", resource_metadata="${publicUrl}/llms.txt"`,
  });
}

async function answer(
  c: Context<AppEnv>,
  message: unknown,
  context: McpContext,
): Promise<Response> {
  const messages: unknown[] = Array.isArray(message) ? message : [message];
  const answers = await Promise.all(messages.map(async (item) => answerRpcMessage(item, context)));
  const sent = answers.filter((item) => item !== null);
  if (sent.length === 0) return c.body(null, 202, MCP_HEADERS);
  return c.json(Array.isArray(message) ? sent : sent[0], 200, MCP_HEADERS);
}

/** Answers the POST requests of the stateless MCP server (Streamable HTTP, JSON answers only). */
export function createMcpHandler(
  api: OpenAPIHono<AppEnv>,
  readCatalog: CatalogReader,
): (c: Context<AppEnv>) => Promise<Response> {
  return async (c) => {
    const body = await readMcpBody(c);
    if (!body.ok) return c.json(body.answer, body.status, MCP_HEADERS);
    const urls = urlsFromEnv(c.env);
    const key = readApiKey(c);
    const call = key === null ? null : createApiCall(api, c, key);
    if (call !== null && (await isRefused(call))) return refuseKey(c, urls);
    const tools = await readTools(c, readCatalog);
    if (paused(c.env)) {
      // Refuse the entire batch before its first tool runs. The API also checks each method.
      const messages: unknown[] = Array.isArray(body.message) ? body.message : [body.message];
      const change = findChangingCall(messages, tools);
      if (change !== undefined) {
        const refusal = buildRpcError(readRpcId(change), "readOnly", pausedMessage);
        return c.json(refusal, 503, { ...MCP_HEADERS, ...retry });
      }
    }
    return answer(c, body.message, { tools, call, urls });
  };
}
