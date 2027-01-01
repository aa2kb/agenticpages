import { Pool } from "pg";

import type { Bindings } from "../types";
import { paused } from "./read-only";
import { startTrace } from "./start-trace";
import { withReadOnly } from "./with-read-only";
import { workerSettings } from "./worker-settings";
import type { WorkerSetting } from "./worker-settings";
import { writeLog } from "./write-log";
/** What the Worker gets from Cloudflare: the bindings, with Hyperdrive instead of an open pool and unchecked settings. */
export type WorkerEnv = Omit<Bindings, WorkerSetting | "DB"> & {
  HYPERDRIVE: Pick<Hyperdrive, "connectionString">;
};

/** Create a request-scoped pool, honor the maintenance window and close every connection on exit. */
export async function withDatabase<T>(
  env: WorkerEnv,
  work: (bindings: Bindings) => Promise<T>,
): Promise<T> {
  const bindings = { ...env, ...workerSettings.parse(env) };
  const { connectionString } = env.HYPERDRIVE;
  const pool = new Pool({ connectionString, max: 2, connectionTimeoutMillis: 8000 });
  pool.on("error", () => {
    // workerd can deliver a socket close notification after deliberate shutdown.
    if (!pool.ending && !pool.ended) {
      writeLog({ level: "error", operation: "database.idle_connection_closed" });
    }
  });
  try {
    const runWithBindings = async (db: Pool): Promise<T> =>
      startTrace(async () => work({ ...bindings, DB: db }));
    if (paused(bindings)) return await withReadOnly(pool, runWithBindings);
    return await runWithBindings(pool);
  } finally {
    await pool.end();
  }
}
