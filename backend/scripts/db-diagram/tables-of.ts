import { getTableName, is } from "drizzle-orm";
import { PgTable } from "drizzle-orm/pg-core";
/** Collects the Drizzle PostgreSQL tables exported by a schema module, sorted by name (stable output). */
export function tablesOf(schema: Record<string, unknown>): PgTable[] {
  return Object.values(schema)
    .filter((v): v is PgTable => is(v, PgTable))
    .toSorted((a, b) => getTableName(a).localeCompare(getTableName(b)));
}
