import type { AnyColumn, SQL } from "drizzle-orm";
import { sql } from "drizzle-orm";

import { values } from "./values";

/** The column holds one of these IDs, however many there are. */
export const isIn = (column: AnyColumn, ids: readonly string[]): SQL =>
  sql`${column} in ${values(ids)}`;
