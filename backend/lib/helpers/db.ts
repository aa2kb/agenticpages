import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";
import { types } from "pg";

import * as schema from "../../db/schema";

// Epoch milliseconds, counters and SUM(integer) must remain numbers on the wire.
function safeInteger(value: string): number {
  const result = Number(value);
  if (!Number.isSafeInteger(result)) throw new RangeError("Unexpected PostgreSQL integer");
  return result;
}
types.setTypeParser(types.builtins.INT8, safeInteger);
types.setTypeParser(types.builtins.NUMERIC, safeInteger);

/** Bind the shared PostgreSQL schema to this invocation’s pool. */
export function createDb(pool: Pool): NodePgDatabase<typeof schema> & { $client: Pool } {
  return drizzle(pool, { schema });
}
export type Db = Omit<ReturnType<typeof createDb>, "$client">;

export { parameters } from "./parameters";
export { transaction } from "./transaction";
export { rows } from "./rows";
export { withDatabase } from "./with-database";
export type { WorkerEnv } from "./with-database";
