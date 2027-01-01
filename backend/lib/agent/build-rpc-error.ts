import { RPC_ERRORS } from "./rpc-types";
import type { RpcId, RpcResponse } from "./rpc-types";

/** An answer that says why a message failed. */
export function buildRpcError(
  id: RpcId,
  reason: keyof typeof RPC_ERRORS,
  message: string,
): RpcResponse {
  return { jsonrpc: "2.0", id, error: { code: RPC_ERRORS[reason], message } };
}
