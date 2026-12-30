/** A D1 shim on node:sqlite for tests. Same surface the app uses: prepare, bind, first, all, run, raw, batch. */
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

type Row = Record<string, unknown>;

class Statement {
  private params: unknown[] = [];
  constructor(private db: DatabaseSync, private sql: string) {}
  bind(...values: unknown[]) {
    this.params = values.map((v) => (v === undefined ? null : v));
    return this as unknown as D1PreparedStatement;
  }
  private stmt() {
    return this.db.prepare(this.sql);
  }
  async first<T = Row>(column?: string): Promise<T | null> {
    const row = this.stmt().get(...(this.params as SQLInputValue[])) as Row | undefined;
    if (!row) return null;
    return (column ? row[column] : row) as T;
  }
  async all<T = Row>() {
    const results = this.stmt().all(...(this.params as SQLInputValue[])) as T[];
    return { results, success: true, meta: { changes: 0, last_row_id: 0, duration: 0, rows_read: results.length, rows_written: 0 } };
  }
  async run() {
    const r = this.stmt().run(...(this.params as SQLInputValue[]));
    return { results: [], success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid), duration: 0, rows_read: 0, rows_written: Number(r.changes) } };
  }
  async raw<T = unknown[]>(): Promise<T[]> {
    const stmt = this.stmt();
    stmt.setReturnArrays(true);
    return stmt.all(...(this.params as SQLInputValue[])) as T[];
  }
}

export function createTestD1(migrationsDir: string): D1Database {
  // Match the D1 limit so a query that only works on desktop SQLite fails locally.
  const options = { enableForeignKeyConstraints: true, limits: { compoundSelect: 5 } };
  const db = new DatabaseSync(":memory:", options);
  db.exec("PRAGMA foreign_keys = ON");
  for (const file of readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort()) {
    for (const part of readFileSync(join(migrationsDir, file), "utf8").split("--> statement-breakpoint")) {
      if (part.trim()) db.exec(part);
    }
  }
  const d1 = {
    prepare: (sql: string) => new Statement(db, sql),
    batch: async (statements: Statement[]) => {
      db.exec("BEGIN");
      try {
        const out = [];
        for (const s of statements) out.push(await s.run());
        db.exec("COMMIT");
        return out;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
    exec: async (sql: string) => {
      db.exec(sql);
      return { count: 1, duration: 0 };
    },
  };
  return d1 as unknown as D1Database;
}
