export type DirectConfig = {
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
  ssl: { rejectUnauthorized: true };
  connectionTimeoutMillis: number;
};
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
  mode: "self-hosted" | "hosted" = "hosted",
): DirectConfig {
  const url = new URL(value ?? "");
  if (
    !database ||
    !/^[A-Za-z0-9_-]+$/.test(database) ||
    !(mode === "self-hosted" || isHosted(url, database)) ||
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
