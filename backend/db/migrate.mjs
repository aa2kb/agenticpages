import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { readMigrationFiles } from "drizzle-orm/migrator";
import { Client } from "pg";

export const migrations = readMigrationFiles({
  migrationsFolder: resolve(import.meta.dirname, "postgres"),
});

// One direct, verified connection. An interrupted release must never record a partial schema.
export async function migrate(client, snapshot) {
  await client.query("BEGIN");
  try {
    await client.query("SET LOCAL lock_timeout = '10s'");
    await client.query("SET LOCAL statement_timeout = '60s'");
    await client.query("SELECT pg_advisory_xact_lock(hashtext('agenticpages.migrations'))");
    if (snapshot) {
      const {
        rows: [objects],
      } = await client.query(`SELECT
        EXISTS (SELECT 1 FROM pg_class WHERE relnamespace='public'::regnamespace) OR
        EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace='public'::regnamespace) OR
        EXISTS (SELECT 1 FROM pg_type WHERE typnamespace='public'::regnamespace) OR
        to_regnamespace('drizzle') IS NOT NULL AS present`);
      if (objects.present) throw new Error("Use an empty database for snapshot imports");
    }
    await client.query("CREATE SCHEMA IF NOT EXISTS drizzle");
    await client.query(
      "CREATE TABLE IF NOT EXISTS drizzle.__drizzle_migrations (id serial PRIMARY KEY, hash text NOT NULL, created_at bigint NOT NULL UNIQUE)",
    );
    const { rows } = await client.query(
      "SELECT hash, created_at FROM drizzle.__drizzle_migrations ORDER BY created_at",
    );
    if (
      rows.some(
        (r, i) =>
          migrations[i]?.hash !== r.hash || migrations[i]?.folderMillis !== Number(r.created_at),
      )
    ) {
      throw new Error("Applied migrations do not match this release");
    }
    for (const change of migrations.slice(rows.length)) {
      for (const statement of change.sql) if (statement.trim()) await client.query(statement);
      if (snapshot && change === migrations[0]) {
        const { importSnapshot } = await import("./import-snapshot.mjs");
        await importSnapshot(client, snapshot);
      }
      await client.query(
        "INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ($1,$2)",
        [change.hash, change.folderMillis],
      );
    }
    await client.query("COMMIT");
    return migrations.length - rows.length;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}

// Only the release process gets a direct URL. The Worker uses Hyperdrive.
export function migrationConfig(value, database, selfHosted = false) {
  const url = new URL(value);
  if (
    !database ||
    !/^[A-Za-z0-9_-]+$/.test(database) ||
    (!selfHosted &&
      (!["dev", "prod"].includes(database) || !url.hostname.endsWith(".psdb.cloud"))) ||
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    url.pathname !== `/${database}` ||
    (url.port && url.port !== "5432") ||
    !url.username ||
    !url.password ||
    url.hash ||
    [...url.searchParams.keys()].some(
      (k) =>
        !["sslmode", "sslrootcert", "sslnegotiation"].includes(k) ||
        url.searchParams.getAll(k).length !== 1,
    ) ||
    !["system", null].includes(url.searchParams.get("sslrootcert")) ||
    !["direct", "postgres", null].includes(url.searchParams.get("sslnegotiation")) ||
    url.searchParams.get("sslmode") !== "verify-full"
  ) {
    throw Error("Expected a verified direct database endpoint");
  }
  return {
    host: url.hostname,
    port: 5432,
    database,
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    ssl: { rejectUnauthorized: true },
    connectionTimeoutMillis: 10_000,
  };
}

export function releaseConfig(env) {
  const target = env.AGENTICPAGES_ENV;
  if (!["dev", "prod"].includes(target) || env.GITHUB_REF !== `refs/heads/release-${target}`) {
    throw Error("Wrong release target");
  }
  return migrationConfig(env.POSTGRES_MIGRATION_URL, target);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const env = process.env;
    const selfHosted = process.argv[2] === "--self-hosted";
    if (selfHosted && (env.AGENTICPAGES_ENV || env.GITHUB_ACTIONS)) throw new Error();
    const snapshot = selfHosted && process.argv[3] === "--from-sqlite" && process.argv[4];
    if (process.argv.length !== (selfHosted ? (snapshot ? 5 : 3) : 2)) throw new Error();
    const config = selfHosted
      ? migrationConfig(env.POSTGRES_MIGRATION_URL, env.POSTGRES_DATABASE, true)
      : releaseConfig(env);
    delete env.POSTGRES_MIGRATION_URL;
    const client = new Client(config);
    try {
      await client.connect();
      const { rows } = await client.query("SELECT current_database() AS name");
      if (rows[0].name !== config.database) throw new Error();
      const count = await migrate(client, snapshot);
      console.log(
        `${
          selfHosted ? "Self-hosted" : config.database === "dev" ? "Dev" : "Prod"
        } PostgreSQL migrations applied`,
        count,
      );
    } finally {
      await client.end();
    }
  } catch (error) {
    const code = /^[A-Z0-9]{5}$/.test(error?.code) ? error.code : "configuration or connection";
    console.error("PostgreSQL migration failed", code);
    process.exitCode = 1;
  }
}
