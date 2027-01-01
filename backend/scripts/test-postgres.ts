import assert from "node:assert/strict";
// Run on the PostgreSQL binaries installed on the runner. No container or shared database.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { Client } from "pg";

import { migrationConfig, releaseConfig, migrate, migrations } from "../db/migrate.ts";

const SCHEMA_TABLES = 34;
function assertInvalidTls(base: string, target: string): void {
  for (const suffix of [
    "",
    "?sslmode=disable",
    "?sslmode=require",
    "?sslmode=verify-full&host=localhost",
    "?sslmode=verify-full&sslmode=disable",
  ]) {
    assert.throws(() => migrationConfig(base + target + suffix, target));
  }
}
const bin =
  process.env.PGBIN ?? execFileSync("pg_config", ["--bindir"], { encoding: "utf8" }).trim();
const port = 5485;
const root = mkdtempSync(join(tmpdir(), "ap-pg-"));
const data = join(root, "data");
// Use the normal pg_ctl wait window. A busy disk can take over 15 seconds to flush on shutdown.
const ctl = (...args: string[]): Buffer =>
  execFileSync(join(bin, "pg_ctl"), ["-D", data, "-w", ...args]);
const url = `postgresql://ap_test@127.0.0.1:${port}/postgres`;
try {
  execFileSync(join(bin, "initdb"), [
    "-D",
    data,
    "--encoding=UTF8",
    "--no-locale",
    "-U",
    "ap_test",
    "--auth=trust",
  ]);
  ctl(
    "-o",
    `-h 127.0.0.1 -p ${port} -c unix_socket_directories='' -c fsync=off -c synchronous_commit=off`,
    "-l",
    join(root, "postgres.log"),
    "start",
  );
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    await client.query("CREATE DATABASE fresh");
    const fresh = new Client({ connectionString: url.replace(/postgres$/, "fresh") });
    await fresh.connect();
    try {
      assert.equal(await migrate(fresh), migrations.length);
      assert.equal(await migrate(fresh), 0);
    } finally {
      await fresh.end();
    }
    const file = join(root, "fixture.sqlite");
    const db = new DatabaseSync(file);
    const sql = join(import.meta.dirname, "../db/migrations");
    for (const entry of readdirSync(sql)
      .filter((s) => s.endsWith(".sql"))
      .toSorted()) {
      db.exec(readFileSync(join(sql, entry), "utf8"));
    }
    db.exec(
      "INSERT INTO users(id,clerk_id,email,created_at,updated_at) VALUES ('old','fixture','person@example.test',1800000000000,1)",
    );
    db.exec(`
      INSERT INTO workspaces(id,name,owner_id,workspace_subdomain,created_at,updated_at) VALUES ('w','Workspace','old','demo',1,1);
      INSERT INTO sites(id,owner_id,workspace_id,name,subdomain,created_at,updated_at) VALUES ('s','old','w','Example','example-page',2,3);
      INSERT INTO analytics_weekly(id,site_id,week_start,synced_at) VALUES (700,'s','2026-12-01',6);
      INSERT INTO frame_tickets(digest,site_id,epoch,parent,credential,target,expires_at)
        VALUES ('sample','s',1,'demo','{"z":1,"a":2}','/',1700000000124);
      CREATE TABLE unexpected (id integer);
    `);
    await assert.rejects(async () => migrate(client, file));
    const ns = await client.query<{ ns: string | null }>("SELECT to_regnamespace('drizzle') AS ns");
    assert.equal(ns.rows[0]?.ns, null);
    db.exec("DROP TABLE unexpected");
    db.close();
    assert.equal(await migrate(client, file), migrations.length);
    const createdAt = await client.query<{ created_at: string }>(
      "SELECT created_at FROM users WHERE id='old'",
    );
    assert.equal(createdAt.rows[0]?.created_at, "1800000000000");
    const sequence = await client.query<{ n: string }>(
      "SELECT nextval('analytics_weekly_id_seq') AS n",
    );
    assert.equal(sequence.rows[0]?.n, "701");
    const credential = await client.query<{ credential: unknown }>(
      "SELECT credential FROM frame_tickets",
    );
    assert.deepEqual(credential.rows[0]?.credential, { a: 2, z: 1 });
    await assert.rejects(async () => migrate(client, file), /empty database/);
    assert.equal(await migrate(client), 0);
    const { rows } = await client.query<{ count: string }>(
      "SELECT count(*) FROM pg_tables WHERE schemaname='public'",
    );
    assert.equal(Number(rows[0]?.count), SCHEMA_TABLES);
    const base = "postgresql://test:fixture@db.horizon.psdb.cloud:5432/";
    for (const target of ["dev", "prod"]) {
      const env = {
        AGENTICPAGES_ENV: target,
        GITHUB_REF: `refs/heads/release-${target}`,
        POSTGRES_MIGRATION_URL: `${base + target}?sslmode=verify-full&sslrootcert=system`,
      };
      const config = releaseConfig(env);
      assert.equal(config.ssl.rejectUnauthorized, true);
      assert.equal(config.database, target);
      assert.throws(() => releaseConfig({ ...env, GITHUB_REF: "refs/heads/main" }));
      const other = target === "dev" ? "prod" : "dev";
      assert.throws(() =>
        releaseConfig({ ...env, POSTGRES_MIGRATION_URL: `${base + other}?sslmode=verify-full` }),
      );
      assertInvalidTls(base, target);
    }
    const custom = "postgresql://test:fixture@db.example.test:5432/pages?sslmode=verify-full";
    assert.equal(migrationConfig(custom, "pages", "self-hosted").database, "pages");
    assert.throws(() => migrationConfig(custom, "pages"));
    assert.throws(() => migrationConfig(custom.replace("5432", "6432"), "pages", "self-hosted"));
    const serverVersion = await client.query<{ server_version: string }>("SHOW server_version");
    console.log(
      "PostgreSQL",
      serverVersion.rows[0]?.server_version,
      "34 tables, migrations and repeat run verified",
    );
  } finally {
    await client.end();
  }
  const result = spawnSync(
    "vitest",
    process.argv.includes("--watch") ? process.argv.slice(2) : ["run", ...process.argv.slice(2)],
    {
      stdio: "inherit",
      env: {
        ...process.env,
        PG_TEST_URL: url,
        VITEST_MAX_WORKERS: process.env.VITEST_MAX_WORKERS ?? "4",
      },
    },
  );
  process.exitCode = result.status ?? 1;
} finally {
  // The server writes this file when it starts and removes it when it stops.
  if (existsSync(join(data, "postmaster.pid"))) ctl("-m", "fast", "stop");
  rmSync(root, { recursive: true, force: true });
}
