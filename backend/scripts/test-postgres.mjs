// Run on the PostgreSQL binaries installed on the runner. No container or shared database.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { Client } from "pg";
import { devConfig, migrate, migrations } from "../db/migrate.mjs";

const bin = process.env.PGBIN || execFileSync("pg_config", ["--bindir"], { encoding: "utf8" }).trim();
const port = 5485;
const root = mkdtempSync(join(tmpdir(), "ap-pg-"));
const data = join(root, "data");
const ctl = (...args) => execFileSync(join(bin, "pg_ctl"), ["-D", data, "-w", "-t", "15", ...args]);
const url = `postgresql://ap_test@127.0.0.1:${port}/postgres`;
let started = false;
try {
  execFileSync(join(bin, "initdb"), ["-D", data, "--encoding=UTF8", "--no-locale", "-U", "ap_test", "--auth=trust"]);
  ctl("-o", `-h 127.0.0.1 -p ${port} -c unix_socket_directories='' -c fsync=off -c synchronous_commit=off`, "-l", join(root, "postgres.log"), "start");
  started = true;
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    assert.equal(await migrate(client), migrations.length);
    assert.equal(await migrate(client), 0);
    const { rows } = await client.query("SELECT count(*) FROM pg_tables WHERE schemaname='public'");
    assert.equal(Number(rows[0].count), 34);
    const mode = devConfig("postgresql://test:fixture@db.horizon.psdb.cloud:5432/dev?sslmode=verify-full&sslrootcert=system");
    assert.equal(mode.ssl.rejectUnauthorized, true);
    for (const invalid of ["prod", "dev?sslmode=disable", "dev?host=localhost"]) {
      assert.throws(() => devConfig("postgresql://test:fixture@db.horizon.psdb.cloud:5432/" + invalid));
    }
    console.log("PostgreSQL", (await client.query("SHOW server_version")).rows[0].server_version, "34 tables, migrations and repeat run verified");
  } finally { await client.end(); }
  const result = spawnSync("vitest", process.argv.includes("--watch") ? process.argv.slice(2) : ["run", ...process.argv.slice(2)], {
    stdio: "inherit", env: { ...process.env, PG_TEST_URL: url, VITEST_MAX_WORKERS: process.env.VITEST_MAX_WORKERS || "4" },
  });
  process.exitCode = result.status ?? 1;
} finally {
  if (started) ctl("-m", "fast", "stop");
  rmSync(root, { recursive: true, force: true });
}
