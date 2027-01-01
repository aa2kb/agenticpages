import { isRecord } from "../helpers/is-record";
import { logFailure } from "../helpers/log-failure";
import { buildRpcError } from "./build-rpc-error";
import { buildToolResult } from "./build-tool-result";
import type { McpContext, RpcId, RpcResponse } from "./rpc-types";
import { ToolFailureError } from "./tool-failure-error";
import type { ApiCall, Tool } from "./tool-types";

const INTERNAL_ERROR = JSON.stringify({
  error: { code: "internal_error", message: "Something went wrong" },
});

function explainMissingKey({ appUrl, publicUrl }: McpContext["urls"]): string {
  return `This tool needs an AgenticPages API key. Send it as "Authorization: Bearer ap_...". Get one by running "agenticpages login" or by creating a key at ${appUrl}/keys. Details: ${publicUrl}/llms.txt`;
}

async function runTool(tool: Tool, args: unknown, call: ApiCall): Promise<unknown> {
  try {
    return buildToolResult(await tool.run(isRecord(args) ? args : {}, call));
  } catch (error) {
    if (error instanceof ToolFailureError) return buildToolResult(error.result);
    logFailure(`mcp.${tool.name}`, "error")(error);
    return { content: [{ type: "text", text: INTERNAL_ERROR }], isError: true };
  }
}

/** Answers `tools/call`: runs the named tool with the caller's key. */
export async function callTool(
  id: RpcId,
  params: Record<string, unknown>,
  context: McpContext,
): Promise<RpcResponse> {
  const { name } = params;
  if (typeof name !== "string") {
    return buildRpcError(id, "invalidParams", "tools/call needs a tool name");
  }
  const tool = context.tools.find((candidate) => candidate.name === name);
  if (tool === undefined) return buildRpcError(id, "invalidParams", `Unknown tool: ${name}`);
  if (context.call === null) {
    return buildRpcError(id, "authRequired", explainMissingKey(context.urls));
  }
  const result = await runTool(tool, params.arguments, context.call);
  return { jsonrpc: "2.0", id, result };
}
