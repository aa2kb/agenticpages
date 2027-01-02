import { toolOutput, toolText } from "../agent/tool-output";
import type { TestResponse, makeHarness } from "./harness";

const APP = "app.agenticpages.test";

export const rpc = (
  method: string,
  params?: unknown,
  id: number | string = 1,
): { jsonrpc: string; id: string | number; method: string; params?: unknown } => ({
  jsonrpc: "2.0",
  id,
  method,
  ...(params === undefined ? {} : { params }),
});

/** Submit an MCP request against the in-process API. */
export async function mcp(
  harness: ReturnType<typeof makeHarness>,
  body: unknown,
  key?: string,
): Promise<TestResponse> {
  return harness.post("/mcp", { key, json: body, host: APP });
}

/** Error bodies carry a per-request id; compare everything else. */
export function withoutRequestId(input: unknown): Record<string, unknown> {
  const body = toolOutput.failure.parse(input);
  return { ...body, error: { ...body.error, requestId: undefined } };
}

/** Call one tool, and give its data and whether it is an error. */
export async function callTool(
  harness: ReturnType<typeof makeHarness>,
  tool: { name: string; args: object },
  key: string,
): Promise<{ data: unknown; isError: boolean }> {
  const params = { name: tool.name, arguments: tool.args };
  const answer = await mcp(harness, rpc("tools/call", params), key);
  return { data: toolText(answer), isError: answer.body("rpc").result.isError };
}
