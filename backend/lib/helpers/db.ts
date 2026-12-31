import { drizzle } from "drizzle-orm/node-postgres";
import { Pool, types, type PoolClient } from "pg";
import type { SQL } from "drizzle-orm";
import * as schema from "../../db/schema";
import type { Bindings } from "../types";

// Epoch milliseconds, counters and SUM(integer) must remain numbers on the wire.
function safeInteger(value: string) {
  const result = Number(value);
  if (!Number.isSafeInteger(result)) throw RangeError("Unexpected PostgreSQL integer");
  return result;
}
types.setTypeParser(types.builtins.INT8, safeInteger);
types.setTypeParser(types.builtins.NUMERIC, safeInteger);

export function createDb(pool: Pool) {
  return drizzle(pool, { schema });
}
export type Db = Omit<ReturnType<typeof createDb>, "$client">;

export async function rows<T extends Record<string, unknown>>(db: Db, statement: SQL) {
  return (await db.execute<T>(statement)).rows;
}

// Only for queries assembled from fixed SQL fragments. Values always travel separately.
export function parameters(query: string) {
  let index = 0;
  return query.replaceAll("?", () => "$" + ++index);
}

export async function transaction<T>(pool: Pool, work: (client: PoolClient) => Promise<T>) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

// Never carry sockets between Worker invocations. Hyperdrive owns the origin pool.
export async function withDatabase<T>(env: unknown, work: (bindings: Bindings) => Promise<T>) {
  const bindings = env as Omit<Bindings, "DB"> & { HYPERDRIVE: Hyperdrive };
  const pool = new Pool({ connectionString: bindings.HYPERDRIVE.connectionString, max: 2, connectionTimeoutMillis: 8000 });
  pool.on("error", () => {
    // workerd can deliver a socket close notification after deliberate shutdown.
    if (!pool.ending && !pool.ended) console.error("PostgreSQL idle connection closed");
  });
  try {
    return await work({ ...bindings, DB: pool });
  } finally {
    await pool.end();
  }
}
