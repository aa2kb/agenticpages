import { resolve } from "node:path";

import { readMigrationFiles } from "drizzle-orm/migrator";
import type { ClientBase } from "pg";
import { Pool } from "pg";
import { onTestFinished } from "vitest";

import { testEnvironment } from "./test-environment";

const ddl = readMigrationFiles({
  migrationsFolder: resolve(import.meta.dirname, "../../db/postgres"),
})
  .flatMap((m) => m.sql)
  .join("\n")
  .replaceAll('"public".', "");

/** A pool on a fresh schema of the server in PG_TEST_URL, with every migration. `close` drops the schema. */
export function openTestSchema(): { pool: Pool; close: () => Promise<void> } {
  const connectionString = testEnvironment.PG_TEST_URL;
  if (
    !connectionString ||
    !/^postgresql:\/\/[a-z_][a-z_0-9]*@127\.0\.0\.1:\d+\/postgres$/.test(connectionString)
  ) {
    throw new Error("Set PG_TEST_URL to a disposable loopback PostgreSQL server");
  }
  const name = `test_${crypto.randomUUID().replaceAll("-", "")}`;
  let ready: Promise<unknown> | undefined;
  // pg-pool awaits onConnect before handing out a client. All clients share one schema setup.
  const options = {
    connectionString,
    max: 3,
    options: `-c search_path=${name}`,
    idleTimeoutMillis: 0,
    async onConnect(client: ClientBase): Promise<void> {
      ready ??= client.query(`CREATE SCHEMA ${name};\n${ddl}`);
      await ready;
    },
  };
  const pool = new Pool(options);
  const query = pool.query.bind(pool);
  const close = async (): Promise<void> => {
    try {
      if (ready) await query(`DROP SCHEMA ${name} CASCADE`);
    } finally {
      await pool.end();
    }
  };
  return { pool, close };
}

/** A fresh schema per harness. Tests use the same driver, constraints and triggers as the Worker. */
export function createTestPool(): Pool {
  const { pool, close } = openTestSchema();
  onTestFinished(close);
  return pool;
}
