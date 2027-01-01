import { traceStore } from "./trace-store";

/** One line of the log. Only IDs, counts and codes: never a message, an address, a link or a secret. */
type LogEntry = {
  readonly level: "error" | "info" | "warn";
  /** What was being done. Fixed per place in the code, so lines can be searched and counted. */
  readonly operation: string;
  /** The code of the error, when one caused this line. */
  readonly code?: string;
  readonly [detail: string]: boolean | number | string | null | undefined;
};

/** Writes one JSON line to the Worker's log, with the trace ID of the running request or scheduled run. */
export function writeLog(entry: LogEntry): void {
  // oxlint-disable-next-line no-console -- The one place where the Worker writes its log
  console.log(JSON.stringify({ ...entry, traceId: traceStore.getStore() ?? null }));
}
