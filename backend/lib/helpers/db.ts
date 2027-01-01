import type { SQL } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool, types } from "pg";
import type { PoolClient, QueryConfig, QueryResult } from "pg";

import * as schema from "../../db/schema";
import type { Bindings } from "../types";
import { maintenance, paused } from "./read-only";
import { startTrace } from "./start-trace";
import { workerSettings } from "./worker-settings";
import type { WorkerSetting } from "./worker-settings";
import { writeLog } from "./write-log";

// Epoch milliseconds, counters and SUM(integer) must remain numbers on the wire.
function safeInteger(value: string): number {
  const result = Number(value);
  if (!Number.isSafeInteger(result)) throw new RangeError("Unexpected PostgreSQL integer");
  return result;
}
types.setTypeParser(types.builtins.INT8, safeInteger);
types.setTypeParser(types.builtins.NUMERIC, safeInteger);

export function createDb(pool: Pool): NodePgDatabase<typeof schema> & { $client: Pool } {
  return drizzle(pool, { schema });
}
export type Db = Omit<ReturnType<typeof createDb>, "$client">;

export async function rows<T extends Record<string, unknown>>(db: Db, statement: SQL) {
  return (await db.execute<T>(statement)).rows;
}

// Only for queries assembled from fixed SQL fragments. Values always travel separately.
export function parameters(query: string): string {
  let index = 0;
  return query.replaceAll("?", () => `$${++index}`);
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

/** What the Worker gets from Cloudflare: the bindings, with Hyperdrive instead of an open pool and unchecked settings. */
export type WorkerEnv = Omit<Bindings, WorkerSetting | "DB"> & {
  HYPERDRIVE: Pick<Hyperdrive, "connectionString">;
};

// Never carry sockets between Worker invocations. Hyperdrive owns the origin pool.
export async function withDatabase<T>(env: WorkerEnv, work: (bindings: Bindings) => Promise<T>) {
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
    if (!paused(bindings)) return await startTrace(async () => work({ ...bindings, DB: pool }));
    // Pin reads to a read-only transaction. Static docs, paused jobs and refused writes
    // do not need a connection. Do not expose a way to check out another client.
    let transaction: Promise<PoolClient> | undefined;
    const start = async (): Promise<PoolClient> => {
      const client = await pool.connect();
      try {
        await client.query("BEGIN READ ONLY");
        return client;
      } catch (error) {
        client.release(true);
        throw error;
      }
    };
    const db = new Proxy(pool, {
      get(target, key) {
        if (key === "connect") throw maintenance();
        if (key !== "query") return Reflect.get(target, key) as unknown;
        return async (query: string | QueryConfig, values?: unknown[]): Promise<QueryResult> => {
          const client = await (transaction ??= start());
          return client.query(query, values);
        };
      },
    });
    try {
      return await startTrace(async () => work({ ...bindings, DB: db }));
    } finally {
      if (transaction) {
        const client = await transaction;
        try {
          await client.query("ROLLBACK");
        } finally {
          client.release(true);
        }
      }
    }
  } finally {
    await pool.end();
  }
}
