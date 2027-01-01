import { isRecord } from "../helpers/is-record";
import type { RpcId } from "./rpc-types";

/** The id of a message, or null when it has none that we can send back. */
export function readRpcId(message: unknown): RpcId {
  const id = isRecord(message) ? message.id : null;
  return typeof id === "string" || typeof id === "number" ? id : null;
}
