import type { SQL, Assume } from "drizzle-orm";
import type { QueryResultRow } from "pg";

import type { Db } from "./db";
/** Execute a parameterized statement and return the rows in database order. */
export async function rows<T extends Record<string, unknown>>(
  db: Db,
  statement: SQL,
): Promise<Assume<T, QueryResultRow>[]> {
  const result = await db.execute<T>(statement);
  return result.rows;
}
