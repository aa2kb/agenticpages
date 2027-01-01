import type { Pool, PoolClient, QueryConfig, QueryResult } from "pg";

import { maintenance } from "./read-only";

async function startReadOnly(pool: Pool): Promise<PoolClient> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN READ ONLY");
    return client;
  } catch (error) {
    client.release(true);
    throw error;
  }
}
async function releaseReadOnly(client: PoolClient): Promise<void> {
  try {
    await client.query("ROLLBACK");
  } finally {
    client.release(true);
  }
}
/** Lazily start one read-only transaction. Block separate checkouts and discard the client on exit. */
export async function withReadOnly<T>(pool: Pool, work: (db: Pool) => Promise<T>): Promise<T> {
  let connection: Promise<PoolClient> | undefined;
  const db = new Proxy(pool, {
    get(target, key) {
      if (key === "connect") throw maintenance();
      if (key !== "query") {
        const value: unknown = Reflect.get(target, key);
        return value;
      }
      return async (query: string | QueryConfig, values?: unknown[]): Promise<QueryResult> => {
        const client = await (connection ??= startReadOnly(pool));
        return client.query(query, values);
      };
    },
  });

  try {
    return await work(db);
  } finally {
    if (connection) await releaseReadOnly(await connection);
  }
}
