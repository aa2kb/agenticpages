import assert from "node:assert/strict";
import { createHash } from "node:crypto";
// One-time upgrade from a local, read-only SQLite snapshot. No Worker or cloud credentials.
import { DatabaseSync } from "node:sqlite";

import type { Client } from "pg";

const TABLE_COUNT = 34;
const BATCH_SIZE = 250;
const MAX_ID = 2_147_483_647;

type Column = { table_name: string; column_name: string; data_type: string };
type Dependency = { child: string; parent: string };
type Source = { client: Client; snapshot: DatabaseSync };
type Table = { table: string; schema: Column[]; fields: string };
type Manifest = Table & { count: number; digest: string };

function quoted(value: string): string {
  assert.match(value, /^[a-z][a-z0-9_]*$/);
  return `"${value}"`;
}

function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => sorted(item));
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .toSorted(([first], [second]) => (first < second ? -1 : 1))
      .map(([key, item]) => [key, sorted(item)]),
  );
}

function checksum(rows: readonly unknown[][]): string {
  const lines = rows.map((row) => JSON.stringify(sorted(row)));
  return createHash("sha256").update(JSON.stringify(lines.toSorted())).digest("hex");
}

/** Replaces each cell of one column type, where it has a value. */
function convertValue(
  rows: unknown[][],
  cells: { schema: Column[]; type: string; change: (cell: unknown) => unknown },
): void {
  for (const row of rows) {
    for (const [index, column] of cells.schema.entries()) {
      if (row[index] !== null && column.data_type === cells.type) {
        row[index] = cells.change(row[index]);
      }
    }
  }
}

function parsed(cell: unknown): unknown {
  assert.ok(typeof cell === "string", "Expected JSON text in the snapshot");
  return JSON.parse(cell);
}

function safeInteger(cell: unknown): number {
  const value = Number(cell);
  assert.ok(Number.isSafeInteger(value));
  return value;
}

function namesIn(snapshot: DatabaseSync, sql: string, ...values: string[]): string[] {
  return snapshot
    .prepare(sql)
    .all(...values)
    .map((row) => String(row.name));
}

/** The tables of the new schema, checked against the snapshot's own. */
async function columnsOf({ client, snapshot }: Source): Promise<Column[]> {
  const source = namesIn(
    snapshot,
    "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name",
  ).filter(
    (table) => !/^(?:_cf_|sqlite_|d1_migrations$|__drizzle_migrations$|_{0,2}void_)/.test(table),
  );
  const { rows: columns } = await client.query<Column>(
    "SELECT table_name, column_name, data_type FROM information_schema.columns WHERE table_schema='public' ORDER BY table_name, ordinal_position",
  );
  const tables = new Set(columns.map((column) => column.table_name));
  assert.equal(tables.size, TABLE_COUNT);
  assert.deepEqual(source, [...tables].toSorted());
  return columns;
}

/** Every table with its columns, each one after the tables it refers to. */
async function tablesInOrder(source: Source): Promise<Table[]> {
  const columns = await columnsOf(source);
  const { rows: dependencies } = await source.client.query<Dependency>(
    `SELECT c.relname AS child, p.relname AS parent FROM pg_constraint k
      JOIN pg_class c ON c.oid=k.conrelid JOIN pg_class p ON p.oid=k.confrelid
      WHERE k.contype='f' AND k.connamespace='public'::regnamespace`,
  );
  const pending = new Set(columns.map((column) => column.table_name).toSorted());
  const isReady = (table: string): boolean =>
    !dependencies.some(
      ({ child, parent }) => child === table && parent !== table && pending.has(parent),
    );
  const ordered: Table[] = [];
  while (pending.size > 0) {
    const table = [...pending].find((name) => isReady(name));
    assert.ok(table, "Cyclic table dependencies");
    const schema = columns.filter((column) => column.table_name === table);
    ordered.push({
      table,
      schema,
      fields: schema.map((column) => quoted(column.column_name)).join(","),
    });
    pending.delete(table);
  }
  return ordered;
}

async function copyTable({ client, snapshot }: Source, source: Table): Promise<Manifest> {
  const { table, schema, fields } = source;
  const actual = namesIn(snapshot, "SELECT name FROM pragma_table_info(?)", table);
  assert.deepEqual(actual.toSorted(), schema.map((column) => column.column_name).toSorted());
  const select = snapshot.prepare(`SELECT ${fields} FROM ${quoted(table)}`);
  select.setReturnArrays(true);
  const rows: unknown[][] = select.all().map((row) => Object.values(row));
  for (let start = 0; start < rows.length; start += BATCH_SIZE) {
    const values: unknown[] = [];
    const tuples = rows
      .slice(start, start + BATCH_SIZE)
      .map((row) => `(${row.map((cell) => `$${values.push(cell)}`).join(",")})`);
    await client.query(
      `INSERT INTO public.${quoted(table)} (${fields}) VALUES ${tuples.join(",")}`,
      values,
    );
  }
  convertValue(rows, { schema, type: "jsonb", change: parsed });
  return { ...source, count: rows.length, digest: checksum(rows) };
}

/** Continues the numbering of the one table with a serial id. */
async function restoreSequence({ client, snapshot }: Source): Promise<void> {
  const last = snapshot
    .prepare(
      `SELECT max(coalesce((SELECT seq FROM sqlite_sequence WHERE name='analytics_weekly'),0),
      coalesce((SELECT max(id) FROM analytics_weekly),0)) AS n`,
    )
    .get()?.n;
  assert.ok(typeof last === "number" && Number.isSafeInteger(last) && last >= 0 && last < MAX_ID);
  await client.query("SELECT setval('public.analytics_weekly_id_seq', $1, $2)", [
    last || 1,
    last !== 0,
  ]);
}

async function verifyTable(client: Client, manifest: Manifest): Promise<void> {
  const { table, schema, fields, count, digest } = manifest;
  const { rows } = await client.query<unknown[]>({
    text: `SELECT ${fields} FROM public.${quoted(table)}`,
    rowMode: "array",
  });
  convertValue(rows, { schema, type: "bigint", change: safeInteger });
  assert.equal(rows.length, count);
  assert.equal(checksum(rows), digest);
}

/** Copies the snapshot into the new database and verifies every row. Run it after the first migration creates the tables and before installing insert triggers. */
export async function importSnapshot(client: Client, file: string): Promise<void> {
  const snapshot = new DatabaseSync(file, { readOnly: true });
  try {
    snapshot.exec("PRAGMA trusted_schema=off; PRAGMA query_only=on; BEGIN");
    const source = { client, snapshot };
    const manifests: Manifest[] = [];
    for (const table of await tablesInOrder(source)) {
      manifests.push(await copyTable(source, table));
    }
    await restoreSequence(source);
    await client.query("SET CONSTRAINTS ALL IMMEDIATE");
    for (const manifest of manifests) await verifyTable(client, manifest);
    const total = manifests.reduce((sum, manifest) => sum + manifest.count, 0);
    process.stdout.write(`Verified snapshot tables ${manifests.length} rows ${total}\n`);
  } finally {
    snapshot.close();
  }
}
