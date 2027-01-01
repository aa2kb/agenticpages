import { isRecord } from "../helpers/is-record";
import type { Tool } from "./tool-types";

/** The first message that calls a tool which can change something, or undefined when there is none. */
export function findChangingCall(messages: readonly unknown[], tools: readonly Tool[]): unknown {
  const readOnly = new Set(
    tools.filter(({ annotations }) => annotations?.readOnlyHint === true).map(({ name }) => name),
  );
  return messages.find((message) => {
    if (!isRecord(message) || message.method !== "tools/call") return false;
    const name = isRecord(message.params) ? message.params.name : undefined;
    return typeof name !== "string" || !readOnly.has(name);
  });
}
