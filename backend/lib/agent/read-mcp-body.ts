import type { Context } from "hono";

import { parseJson } from "../helpers/parse-json";
import type { AppEnv } from "../types";
import { buildRpcError } from "./build-rpc-error";
import { isSupportedProtocol } from "./is-supported-protocol";
import { MCP_PROTOCOLS } from "./mcp-protocols";
import type { RpcResponse } from "./rpc-types";

/** The message of an MCP request, or the answer that says why it is refused. */
type McpBody =
  | { readonly ok: true; readonly message: unknown }
  | { readonly answer: RpcResponse; readonly ok: false; readonly status: 400 | 413 };

/** A larger body is refused before it is parsed: 25 MB. */
const MAX_BODY_BYTES = 26_214_400;

const refuse = (
  reason: "invalidRequest" | "parse",
  message: string,
  status: 400 | 413 = 400,
): McpBody => ({ answer: buildRpcError(null, reason, message), ok: false, status });

/** The text of the body, or null when it is too large. */
async function readText(c: Context<AppEnv>): Promise<string | null> {
  const declared = Number(c.req.header("content-length") ?? 0);
  if (declared > MAX_BODY_BYTES) return null;
  const body = await c.req.text();
  return body.length > MAX_BODY_BYTES ? null : body;
}

/** Reads the JSON-RPC message, or the list of messages, of a request. */
export async function readMcpBody(c: Context<AppEnv>): Promise<McpBody> {
  const version = c.req.header("mcp-protocol-version") ?? "";
  if (version !== "" && !isSupportedProtocol(version)) {
    const supported = MCP_PROTOCOLS.join(", ");
    const text = `Unsupported MCP protocol version ${version}. Supported: ${supported}`;
    return refuse("invalidRequest", text);
  }
  const body = await readText(c);
  if (body === null) return refuse("invalidRequest", "The request is too large", 413);
  const message = parseJson(body);
  if (message === undefined) return refuse("parse", "The body is not valid JSON");
  return Array.isArray(message) && message.length === 0
    ? refuse("invalidRequest", "An empty batch is not valid")
    : { ok: true, message };
}
