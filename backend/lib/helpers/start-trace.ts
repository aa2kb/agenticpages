import { randomId } from "./ids";
import { traceStore } from "./trace-store";

/** As long as a request ID. */
const ID_LENGTH = 20;

/** Runs the work of one request or scheduled run under its own new trace ID. */
export async function startTrace<Result>(work: () => Promise<Result>): Promise<Result> {
  return traceStore.run(`trace_${randomId(ID_LENGTH)}`, work);
}
