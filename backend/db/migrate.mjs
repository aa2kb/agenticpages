import { readMigrationFiles } from "drizzle-orm/migrator";
import { Client } from "pg";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const migrations = readMigrationFiles({ migrationsFolder: resolve(import.meta.dirname, "postgres") });

// One direct, verified connection. An interrupted release must never record a partial schema.
export async function migrate(client) {
  await client.query("BEGIN");
  try {
    await client.query("SET LOCAL lock_timeout = '10s'");
    await client.query("SET LOCAL statement_timeout = '60s'");
    await client.query("SELECT pg_advisory_xact_lock(hashtext('agenticpages.migrations'))");
    await client.query("CREATE SCHEMA IF NOT EXISTS drizzle");
    await client.query("CREATE TABLE IF NOT EXISTS drizzle.__drizzle_migrations (id serial PRIMARY KEY, hash text NOT NULL, created_at bigint NOT NULL UNIQUE)");
    const { rows } = await client.query("SELECT hash, created_at FROM drizzle.__drizzle_migrations ORDER BY created_at");
    if (rows.some((r, i) => migrations[i]?.hash !== r.hash || migrations[i]?.folderMillis !== Number(r.created_at))) {
      throw Error("Applied migrations do not match this release");
    }
    for (const change of migrations.slice(rows.length)) {
      for (const statement of change.sql) if (statement.trim()) await client.query(statement);
      await client.query("INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ($1,$2)", [change.hash, change.folderMillis]);
    }
    await client.query("COMMIT");
    return migrations.length - rows.length;
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  }
}

export function devConfig(value) {
  const url = new URL(value);
  if (!["postgres:", "postgresql:"].includes(url.protocol) || url.pathname !== "/dev" ||
      !url.hostname.endsWith(".psdb.cloud") || (url.port && url.port !== "5432") ||
      !url.username || !url.password || url.hash ||
      [...url.searchParams.keys()].some(k => !["sslmode", "sslrootcert", "sslnegotiation"].includes(k)) ||
      !["system", null].includes(url.searchParams.get("sslrootcert")) ||
      !["direct", "postgres", null].includes(url.searchParams.get("sslnegotiation")) ||
      !["require", "verify-full", null].includes(url.searchParams.get("sslmode"))) throw Error("Expected the direct dev endpoint");
  return {
    host: url.hostname, port: 5432, database: "dev",
    user: decodeURIComponent(url.username), password: decodeURIComponent(url.password),
    ssl: { rejectUnauthorized: true }, connectionTimeoutMillis: 10000,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    if (process.env.AGENTICPAGES_ENV !== "dev" || process.env.GITHUB_REF !== "refs/heads/release-dev") throw Error();
    const client = new Client(devConfig(process.env.DEV_POSTGRES_MIGRATION_URL));
    try {
      await client.connect();
      const { rows } = await client.query("SELECT current_database() AS name");
      if (rows[0].name !== "dev") throw Error();
      console.log("Dev PostgreSQL migrations applied", await migrate(client));
    } finally { await client.end(); }
  } catch (error) {
    const code = /^[A-Z0-9]{5}$/.test(error?.code) ? error.code : "configuration or connection";
    console.error("Dev database migration failed", code);
    process.exitCode = 1;
  }
}
