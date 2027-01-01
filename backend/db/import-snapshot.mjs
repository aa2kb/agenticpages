import assert from "node:assert/strict";
import { createHash } from "node:crypto";
// One-time upgrade from a local, read-only SQLite snapshot. No Worker or cloud credentials.
import { DatabaseSync } from "node:sqlite";

const name = (value) => {
  assert.match(value, /^[a-z][a-z0-9_]*$/);
  return `"${value}"`;
};
const sorted = (value) =>
  Array.isArray(value)
    ? value.map(sorted)
    : value && typeof value === "object"
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((k) => [k, sorted(value[k])]),
        )
      : value;
const checksum = (rows) =>
  createHash("sha256")
    .update(JSON.stringify(rows.map((row) => JSON.stringify(sorted(row))).sort()))
    .digest("hex");

// Run after the first migration creates the tables and before installing insert triggers.
export async function importSnapshot(client, file) {
  const snapshot = new DatabaseSync(file, { readOnly: true });
  try {
    snapshot.exec("PRAGMA trusted_schema=off; PRAGMA query_only=on; BEGIN");
    const source = snapshot
      .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
      .all()
      .map((t) => t.name)
      .filter((t) => !/^(?:_cf_|sqlite_|d1_migrations$|__drizzle_migrations$|_{0,2}void_)/.test(t));
    const { rows: columns } = await client.query(
      "SELECT table_name, column_name, data_type FROM information_schema.columns WHERE table_schema='public' ORDER BY table_name, ordinal_position",
    );
    const tables = [...new Set(columns.map((c) => c.table_name))].sort();
    assert.equal(tables.length, 34);
    assert.deepEqual(source, tables);
    const { rows: deps } =
      await client.query(`SELECT c.relname AS child, p.relname AS parent FROM pg_constraint k
      JOIN pg_class c ON c.oid=k.conrelid JOIN pg_class p ON p.oid=k.confrelid
      WHERE k.contype='f' AND k.connamespace='public'::regnamespace`);
    const pending = new Set(tables);
    const manifests = [];
    while (pending.size > 0) {
      const table = tables.find(
        (t) =>
          pending.has(t) &&
          !deps.some((d) => d.child === t && d.parent !== t && pending.has(d.parent)),
      );
      assert.ok(table, "Cyclic table dependencies");
      const schema = columns.filter((c) => c.table_name === table);
      const names = schema.map((c) => c.column_name);
      const fields = names.map(name).join(",");
      const actual = snapshot
        .prepare("SELECT name FROM pragma_table_info(?)")
        .all(table)
        .map((c) => c.name);
      assert.deepEqual(actual.sort(), [...names].sort());
      const select = snapshot.prepare(`SELECT ${fields} FROM ${name(table)}`);
      select.setReturnArrays(true);
      const rows = select.all();
      for (let start = 0; start < rows.length; start += 250) {
        const values = [];
        const tuples = rows
          .slice(start, start + 250)
          .map((row) => `(${row.map((v) => "$" + values.push(v)).join(",")})`);
        await client.query(
          `INSERT INTO public.${name(table)} (${fields}) VALUES ${tuples.join(",")}`,
          values,
        );
      }
      for (const row of rows) {
        schema.forEach((c, i) => {
          if (row[i] !== null && c.data_type === "jsonb") row[i] = JSON.parse(row[i]);
        });
      }
      manifests.push({ table, schema, fields, count: rows.length, digest: checksum(rows) });
      pending.delete(table);
    }
    const high = snapshot
      .prepare(`SELECT max(coalesce((SELECT seq FROM sqlite_sequence WHERE name='analytics_weekly'),0),
      coalesce((SELECT max(id) FROM analytics_weekly),0)) AS n`)
      .get().n;
    assert.ok(Number.isSafeInteger(high) && high >= 0 && high < 2_147_483_647);
    await client.query("SELECT setval('public.analytics_weekly_id_seq', $1, $2)", [
      high || 1,
      high !== 0,
    ]);
    await client.query("SET CONSTRAINTS ALL IMMEDIATE");
    for (const { table, schema, fields, count, digest } of manifests) {
      const { rows } = await client.query({
        text: `SELECT ${fields} FROM public.${name(table)}`,
        rowMode: "array",
      });
      for (const row of rows) {
        schema.forEach((c, i) => {
          if (row[i] !== null && c.data_type === "bigint") {
            row[i] = Number(row[i]);
            assert.ok(Number.isSafeInteger(row[i]));
          }
        });
      }
      assert.equal(rows.length, count);
      assert.equal(checksum(rows), digest);
    }
    console.log(
      "Verified snapshot tables",
      manifests.length,
      "rows",
      manifests.reduce((n, t) => n + t.count, 0),
    );
  } finally {
    snapshot.close();
  }
}
