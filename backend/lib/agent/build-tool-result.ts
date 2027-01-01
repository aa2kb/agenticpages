import { isRecord } from "../helpers/is-record";
import type { ApiResult } from "./tool-types";

/** The answer to a tool call, in the shape of the protocol. */
type ToolResult = {
  content: { type: "text"; text: string }[];
  isError: boolean;
  structuredContent?: Record<string, unknown>;
};

const FIRST_ERROR = 400;
const INDENT = 2;

/** The tool result for an API answer: the JSON text, marked as an error for status 400 and above. */
export function buildToolResult({ data, status }: ApiResult): ToolResult {
  const text = typeof data === "string" ? data : JSON.stringify(data, null, INDENT);
  return {
    content: [{ type: "text", text }],
    ...(isRecord(data) && { structuredContent: data }),
    isError: status >= FIRST_ERROR,
  };
}
