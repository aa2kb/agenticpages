import { AsyncLocalStorage } from "node:async_hooks";

/** Carries the trace ID of the request or scheduled run that the current code belongs to, for its log lines. */
export const traceStore = new AsyncLocalStorage<string>();
