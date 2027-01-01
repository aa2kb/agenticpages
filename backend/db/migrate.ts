import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { readMigrationFiles } from "drizzle-orm/migrator";
import { Client } from "pg";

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

const ALLOWED_OPTIONS: ReadonlySet<string> = new Set(["sslmode", "sslrootcert", "sslnegotiation"]);

/** TLS with a verified certificate, each option given once and nothing else. */
function isVerifiedTls(options: URLSearchParams): boolean {
  const names = [...options.keys()];
  return (
    names.every((name) => ALLOWED_OPTIONS.has(name) && options.getAll(name).length === 1) &&
    ["system", null].includes(options.get("sslrootcert")) &&
    ["direct", "postgres", null].includes(options.get("sslnegotiation")) &&
    options.get("sslmode") === "verify-full"
  );
}

/** A direct PostgreSQL address with a login, on the usual port, for exactly this database. */
function isDirectAddress(url: URL, database: string): boolean {
  return (
    ["postgres:", "postgresql:"].includes(url.protocol) &&
    url.pathname === `/${database}` &&
    (!url.port || url.port === "5432") &&
    Boolean(url.username && url.password) &&
    !url.hash
  );
}

function isHosted(url: URL, database: string): boolean {
  return ["dev", "prod"].includes(database) && url.hostname.endsWith(".psdb.cloud");
}

/** Connection settings from a migration URL. Only the release process gets a direct URL; the Worker uses Hyperdrive. */
export function migrationConfig(
  value: string | undefined,
  database: string | undefined,
  selfHosted = false,
) {
  const url = new URL(value ?? "");
  if (
    !database ||
    !/^[A-Za-z0-9_-]+$/.test(database) ||
    !(selfHosted || isHosted(url, database)) ||
    !isDirectAddress(url, database) ||
    !isVerifiedTls(url.searchParams)
  ) {
    throw new Error("Expected a verified direct database endpoint");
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

/** The connection settings of a release, only on the branch of its own environment. */
export function releaseConfig(env: Environment) {
  const target = env.AGENTICPAGES_ENV;
  if (
    !target ||
    !["dev", "prod"].includes(target) ||
    env.GITHUB_REF !== `refs/heads/release-${target}`
  ) {
    throw new Error("Wrong release target");
  }
  return migrationConfig(env.POSTGRES_MIGRATION_URL, target);
}

type Plan = { config: ReturnType<typeof migrationConfig>; label: string; snapshot?: string };

/** `--self-hosted [--from-sqlite <file>]`, or no arguments in a release. */
function planFrom(args: string[], env: Environment): Plan {
  if (args.length === 0) {
    const config = releaseConfig(env);
    return { config, label: config.database === "dev" ? "Dev" : "Prod" };
  }
  const [mode, option, snapshot] = args;
  const isImport = args.length === 3 && option === "--from-sqlite" && Boolean(snapshot);
  if (mode !== "--self-hosted" || !(args.length === 1 || isImport)) {
    throw new Error("Unknown arguments");
  }
  if (env.AGENTICPAGES_ENV || env.GITHUB_ACTIONS) throw new Error("Not a self-hosted environment");
  const config = migrationConfig(env.POSTGRES_MIGRATION_URL, env.POSTGRES_DATABASE, true);
  return { config, label: "Self-hosted", ...(snapshot && { snapshot }) };
}

async function main(): Promise<void> {
  const { config, label, snapshot } = planFrom(process.argv.slice(2), process.env);
  delete process.env.POSTGRES_MIGRATION_URL;
  const client = new Client(config);
  try {
    await client.connect();
    const { rows } = await client.query<{ name: string }>("SELECT current_database() AS name");
    if (rows[0]?.name !== config.database) throw new Error("Connected to another database");
    const count = await migrate(client, snapshot);
    console.log(`${label} PostgreSQL migrations applied`, count);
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
    console.error("PostgreSQL migration failed", reasonFor(error));
    process.exitCode = 1;
  }
}
