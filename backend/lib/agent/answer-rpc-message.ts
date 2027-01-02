import { isRecord } from "../helpers/is-record";
import { buildRpcError } from "./build-rpc-error";
import { callTool } from "./call-tool";
import { isSupportedProtocol } from "./is-supported-protocol";
import { MCP_PROTOCOLS } from "./mcp-protocols";
import { readRpcId } from "./read-rpc-id";
import type { McpContext, RpcResponse } from "./rpc-types";

const SERVER_INFO = { name: "agenticpages", title: "AgenticPages", version: "1.0.0" };

function describeServer(asked: unknown, appUrl: string): unknown {
  const supported = typeof asked === "string" && isSupportedProtocol(asked);
  return {
    protocolVersion: supported ? asked : MCP_PROTOCOLS[0],
    capabilities: { tools: { listChanged: false } },
    serverInfo: SERVER_INFO,
    instructions:
      "Publish and manage static websites on AgenticPages. Use publish_site to put a folder of files online at https://<workspace>.agenticpages.dev/<name>. " +
      "New sites are private: ask the user before you open one to more people with set_site_access. " +
      "Use list_comments, add_comment and update_comment to work with feedback on a page, and view_page to check what you can open. " +
      `A key is needed for tool calls: ${appUrl}/keys.`,
  };
}

const describeTools = (tools: McpContext["tools"]): unknown => ({
  tools: tools.map(({ annotations, description, inputSchema, name }) => ({
    name,
    description,
    inputSchema,
    ...(annotations !== undefined && { annotations }),
  })),
});

/**
 * Answers one JSON-RPC 2.0 message of the stateless MCP server. Gives null for a notification, which gets no
 * answer. The HTTP part is in create-mcp-handler.ts.
 */
export async function answerRpcMessage(
  message: unknown,
  context: McpContext,
): Promise<RpcResponse | null> {
  const id = readRpcId(message);
  if (!isRecord(message) || message.jsonrpc !== "2.0" || typeof message.method !== "string") {
    return buildRpcError(id, "invalidRequest", "Invalid JSON-RPC request");
  }
  if (message.id === undefined) return null;
  const params = isRecord(message.params) ? message.params : {};
  switch (message.method) {
    case "initialize": {
      const result = describeServer(params.protocolVersion, context.urls.appUrl);
      return { jsonrpc: "2.0", id, result };
    }
    case "ping": {
      return { jsonrpc: "2.0", id, result: {} };
    }
    case "tools/list": {
      return { jsonrpc: "2.0", id, result: describeTools(context.tools) };
    }
    case "tools/call": {
      return callTool(id, params, context);
    }
    default: {
      return buildRpcError(id, "methodNotFound", `Method not found: ${message.method}`);
    }
  }
}
