import type { SQL } from "drizzle-orm";
import { sql } from "drizzle-orm";

/** Bind directory identifiers as a JSON array in PostgreSQL. */

export const values = (ids: readonly string[]): SQL =>
  sql`(select value from jsonb_array_elements_text(${JSON.stringify(ids)}))`;
