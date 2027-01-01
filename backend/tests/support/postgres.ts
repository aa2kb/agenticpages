import { resolve } from "node:path";

import { readMigrationFiles } from "drizzle-orm/migrator";
import { Pool } from "pg";
import { afterEach } from "vitest";

const ddl = readMigrationFiles({
  migrationsFolder: resolve(import.meta.dirname, "../../db/postgres"),
})
  .flatMap((m) => m.sql)
  .join("\n")
  .replaceAll('"public".', "");
const cleanup = new Set<() => Promise<void>>();
afterEach(async () => {
  const tasks = Array.from(cleanup);
  cleanup.clear();
  await Promise.all(tasks.map((dispose) => dispose()));
});

/** A fresh schema per harness. Tests use the same driver, constraints and triggers as the Worker. */
export function createTestPool() {
  const connectionString = process.env.PG_TEST_URL;
  if (
    !connectionString ||
    !/^postgresql:\/\/[a-z_][a-z_0-9]*@127\.0\.0\.1:\d+\/postgres$/.test(connectionString)
  ) {
    throw new Error("Set PG_TEST_URL to a disposable loopback PostgreSQL server");
  }
  const name = `test_${crypto.randomUUID().replaceAll("-", "")}`;
  let ready: Promise<void> | undefined;
  const pool = new Pool({
    connectionString,
    max: 3,
    options: `-c search_path=${name}`,
    idleTimeoutMillis: 0,
    async onConnect(client) {
      ready ??= client.query(`CREATE SCHEMA ${name};\n${ddl}`).then(() => {});
      await ready;
    },
  });
  const query = pool.query.bind(pool);
  cleanup.add(async () => {
    try {
      if (ready) await query(`DROP SCHEMA ${name} CASCADE`);
    } finally {
      await pool.end();
    }
  });
  return pool;
}
