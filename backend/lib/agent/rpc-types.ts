import type { ApiCall, Tool } from "./tool-types";

/** The error codes of JSON-RPC 2.0, and two of our own. */
export const RPC_ERRORS = {
  parse: -32_700,
  invalidRequest: -32_600,
  methodNotFound: -32_601,
  invalidParams: -32_602,
  /** A tool needs a key and none was sent. */
  authRequired: -32_001,
  /** Changes are paused. */
  readOnly: -32_003,
} as const;

/** The id of a message. An answer to a message without a readable id has null. */
export type RpcId = string | number | null;

/** An answer: a result or an error. */
export type RpcResponse = {
  jsonrpc: "2.0";
  id: RpcId;
  result?: unknown;
  error?: { code: number; message: string };
};

/** What the server needs to answer a message. */
export type McpContext = {
  tools: Tool[];
  /** An API call inside the Worker with the caller's key, or null when no key was sent. */
  call: ApiCall | null;
  /** Used in the message that says how to get a key. */
  urls: { publicUrl: string; appUrl: string };
};
