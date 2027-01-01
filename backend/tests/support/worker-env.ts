import type { WorkerEnv } from "../../lib/helpers/db";
import type { Bindings } from "../../lib/types";
import { makeEnv } from "./env";

/** The environment as the Worker gets it: Hyperdrive instead of an open pool. */
export function makeWorkerEnv(overrides: Partial<Omit<Bindings, "DB">> = {}): WorkerEnv {
  const { DB, ...bindings } = makeEnv().env;
  const connectionString = DB.options.connectionString ?? "";
  return { ...bindings, HYPERDRIVE: { connectionString }, ...overrides };
}
