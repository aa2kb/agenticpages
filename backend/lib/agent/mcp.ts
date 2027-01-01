/**
 * A small stateless MCP server (Streamable HTTP, JSON responses only). JSON-RPC 2.0 handling lives here;
 * the HTTP wiring and the in-process API call are in routes/agent.ts.
 */
import { logFailure } from "../helpers/log-failure";
import type { ApiCall, ApiResult, Tool } from "./tools";

export const MCP_PROTOCOLS = ["2025-06-18", "2025-03-26"] as const;
export const SERVER_INFO = { name: "agenticpages", title: "AgenticPages", version: "1.0.0" };
/** A request body larger than this is refused before parsing. */
export const MCP_MAX_BODY_BYTES = 25 * 1024 * 1024;

export const ERR = {
  parse: -32_700,
  invalidRequest: -32_600,
  methodNotFound: -32_601,
  invalidParams: -32_602,
  internal: -32_603,
  /** Application error: a tool needs a key and none was sent. */
  authRequired: -32_001,
} as const;

type RpcId = string | number | null;
export type RpcRequest = {
  jsonrpc: "2.0";
  id?: RpcId;
  method: string;
  params?: Record<string, unknown>;
};
export type RpcResponse = {
  jsonrpc: "2.0";
  id: RpcId;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
};

export type McpContext = {
  tools: Tool[];
  /** In-process API call that already carries the caller's key, or null when no key was sent. */
  call: ApiCall | null;
  /** Used in the "how to get a key" message. */
  urls: { publicUrl: string; appUrl: string };
};

const rpcError = (id: RpcId, code: number, message: string, data?: unknown): RpcResponse => ({
  jsonrpc: "2.0",
  id,
  error: { code, message, ...(data === undefined ? {} : { data }) },
});
const rpcResult = (id: RpcId, result: unknown): RpcResponse => ({ jsonrpc: "2.0", id, result });

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

export const NO_KEY_MESSAGE = (urls: { publicUrl: string; appUrl: string }) =>
  `This tool needs an AgenticPages API key. Send it as "Authorization: Bearer ap_...". Get one by running "agenticpages login" or by creating a key at ${urls.appUrl}/keys. Details: ${urls.publicUrl}/llms.txt`;

/** The tool result for an API answer: the JSON text, flagged as an error for status 400 and above. */
export function toolResult(res: ApiResult) {
  const text = typeof res.data === "string" ? res.data : JSON.stringify(res.data, null, 2);
  return {
    content: [{ type: "text", text }],
    ...(res.data && typeof res.data === "object" && !Array.isArray(res.data)
      ? { structuredContent: res.data }
      : {}),
    isError: res.status >= 400,
  };
}

/** Handles one JSON-RPC message. Returns null for notifications (no answer is sent). */
export async function handleMessage(msg: unknown, ctx: McpContext): Promise<RpcResponse | null> {
  if (!isObject(msg) || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
    return rpcError(
      isObject(msg) && (typeof msg.id === "string" || typeof msg.id === "number") ? msg.id : null,
      ERR.invalidRequest,
      "Invalid JSON-RPC request",
    );
  }
  const req = msg as unknown as RpcRequest;
  const isNotification = !("id" in req) || req.id === undefined;
  const id: RpcId = req.id ?? null;
  const params = isObject(req.params) ? req.params : {};

  if (isNotification) return null; // notifications/initialized, notifications/cancelled, etc.

  switch (req.method) {
    case "initialize": {
      const asked = typeof params.protocolVersion === "string" ? params.protocolVersion : "";
      const protocolVersion = (MCP_PROTOCOLS as readonly string[]).includes(asked)
        ? asked
        : MCP_PROTOCOLS[0];
      return rpcResult(id, {
        protocolVersion,
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions: `Publish and manage static websites on AgenticPages. Use publish_site to put a folder of files online at https://<workspace>.agenticpages.dev/<name>. A key is needed for tool calls: ${ctx.urls.appUrl}/keys.`,
      });
    }
    case "ping": {
      return rpcResult(id, {});
    }
    case "tools/list": {
      return rpcResult(id, {
        tools: ctx.tools.map(({ name, description, inputSchema, annotations }) => ({
          name,
          description,
          inputSchema,
          ...(annotations ? { annotations } : {}),
        })),
      });
    }
    case "tools/call": {
      const name = params.name;
      if (typeof name !== "string") {
        return rpcError(id, ERR.invalidParams, "tools/call needs a tool name");
      }
      const tool = ctx.tools.find((t) => t.name === name);
      if (!tool) return rpcError(id, ERR.invalidParams, `Unknown tool: ${name}`);
      if (!ctx.call) return rpcError(id, ERR.authRequired, NO_KEY_MESSAGE(ctx.urls));
      const args = isObject(params.arguments) ? params.arguments : {};
      try {
        return rpcResult(id, toolResult(await tool.run(args, ctx.call)));
      } catch (error) {
        // Composite tools throw ToolFailure for answers from the API that stopped them.
        if (error instanceof ToolFailure) return rpcResult(id, toolResult(error.result));
        logFailure(`mcp.${tool.name}`, "error")(error);
        return rpcResult(id, {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                error: { code: "internal_error", message: "Something went wrong" },
              }),
            },
          ],
          isError: true,
        });
      }
    }
    default: {
      return rpcError(id, ERR.methodNotFound, `Method not found: ${req.method}`);
    }
  }
}

/** Thrown inside composite tools when an API call fails: the tool result is that API answer. */
export class ToolFailure extends Error {
  readonly result: ApiResult;

  constructor(result: ApiResult) {
    super("tool failed");
    this.result = result;
  }
}
