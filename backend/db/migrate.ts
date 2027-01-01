import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { readMigrationFiles } from "drizzle-orm/migrator";
import { Client } from "pg";

import { migrationConfig } from "./migration-config.ts";
import { releaseConfig } from "./release-config.ts";

export { migrationConfig } from "./migration-config.ts";
export { releaseConfig } from "./release-config.ts";

/** The application's PostgreSQL migrations, in order. */
export const migrations = readMigrationFiles({
  migrationsFolder: resolve(import.meta.dirname, "postgres"),
});

type Applied = { hash: string; created_at: string };
type Environment = Record<string, string | undefined>;

/** Snapshots only go into an empty database. */
async function requireEmpty(client: Client): Promise<void> {
  const { rows } = await client.query<{ present: boolean }>(`SELECT
        EXISTS (SELECT 1 FROM pg_class WHERE relnamespace='public'::regnamespace) OR
        EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace='public'::regnamespace) OR
        EXISTS (SELECT 1 FROM pg_type WHERE typnamespace='public'::regnamespace) OR
        to_regnamespace('drizzle') IS NOT NULL AS present`);
  if (rows[0]?.present !== false) throw new Error("Use an empty database for snapshot imports");
}

/** The number of migrations already applied. Refuses a database with another history. */
async function countApplied(client: Client): Promise<number> {
  await client.query("CREATE SCHEMA IF NOT EXISTS drizzle");
  await client.query(
    "CREATE TABLE IF NOT EXISTS drizzle.__drizzle_migrations (id serial PRIMARY KEY, hash text NOT NULL, created_at bigint NOT NULL UNIQUE)",
  );
  const { rows } = await client.query<Applied>(
    "SELECT hash, created_at FROM drizzle.__drizzle_migrations ORDER BY created_at",
  );
  for (const [index, row] of rows.entries()) {
    const known = migrations[index];
    if (known?.hash !== row.hash || known.folderMillis !== Number(row.created_at)) {
      throw new Error("Applied migrations do not match this release");
    }
  }
  return rows.length;
}

async function applyMigrations(client: Client, snapshot?: string): Promise<number> {
  await client.query("SET LOCAL lock_timeout = '10s'");
  await client.query("SET LOCAL statement_timeout = '60s'");
  await client.query("SELECT pg_advisory_xact_lock(hashtext('agenticpages.migrations'))");
  if (snapshot) await requireEmpty(client);
  const applied = await countApplied(client);
  for (const change of migrations.slice(applied)) {
    for (const statement of change.sql) if (statement.trim()) await client.query(statement);
    if (snapshot && change === migrations[0]) {
      const { importSnapshot } = await import("./import-snapshot.ts");
      await importSnapshot(client, snapshot);
    }
    await client.query(
      "INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ($1,$2)",
      [change.hash, change.folderMillis],
    );
  }
  return migrations.length - applied;
}

/** Applies what is missing over one direct, verified connection. An interrupted release never records a partial schema. */
export async function migrate(client: Client, snapshot?: string): Promise<number> {
  await client.query("BEGIN");
  try {
    const count = await applyMigrations(client, snapshot);
    await client.query("COMMIT");
    return count;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}

type Plan = { config: ReturnType<typeof migrationConfig>; label: string; snapshot?: string };

function selfHostedSnapshot(args: string[]): string | undefined {
  const [mode, option, snapshot] = args;
  const isImport = args.length === 3 && option === "--from-sqlite" && Boolean(snapshot);
  if (mode !== "--self-hosted" || !(args.length === 1 || isImport)) {
    throw new Error("Unknown arguments");
  }
  return snapshot;
}
/** `--self-hosted [--from-sqlite <file>]`, or no arguments in a release. */
function planFrom(args: string[], env: Environment): Plan {
  if (args.length === 0) {
    const config = releaseConfig(env);
    return { config, label: config.database === "dev" ? "Dev" : "Prod" };
  }
  const snapshot = selfHostedSnapshot(args);
  if (env.AGENTICPAGES_ENV || env.GITHUB_ACTIONS) throw new Error("Not a self-hosted environment");
  const config = migrationConfig(env.POSTGRES_MIGRATION_URL, env.POSTGRES_DATABASE, "self-hosted");
  return { config, label: "Self-hosted", ...(snapshot && { snapshot }) };
}

async function main(): Promise<void> {
  const { migrationEnvironment } = await import("../scripts/migration-environment.ts");
  const { config, label, snapshot } = planFrom(process.argv.slice(2), migrationEnvironment());
  const client = new Client(config);
  try {
    await client.connect();
    const { rows } = await client.query<{ name: string }>("SELECT current_database() AS name");
    if (rows[0]?.name !== config.database) throw new Error("Connected to another database");
    const count = await migrate(client, snapshot);
    process.stdout.write(`${label} PostgreSQL migrations applied ${count}\n`);
  } finally {
    await client.end();
  }
}

/** PostgreSQL's own five-character code. Any other detail could hold the connection address. */
function reasonFor(error: unknown): string {
  const code = error instanceof Error && "code" in error ? error.code : undefined;
  return typeof code === "string" && /^[A-Z0-9]{5}$/.test(code)
    ? code
    : "configuration or connection";
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    await main();
  } catch (error) {
    process.stderr.write(`PostgreSQL migration failed ${reasonFor(error)}\n`);
    process.exitCode = 1;
  }
}
