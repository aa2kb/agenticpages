import type { AnyColumn, SQL } from "drizzle-orm";
import { or, sql } from "drizzle-orm";

/** One of these columns contains the text, whatever the case. Without text everything matches. */
export function containsText(
  text: string | undefined,
  columns: readonly AnyColumn[],
): SQL | undefined {
  if (!text) return undefined;
  return or(...columns.map((column) => sql`position(lower(${text}) in lower(${column})) > 0`));
}
