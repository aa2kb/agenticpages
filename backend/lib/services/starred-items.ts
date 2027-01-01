import { and, eq, sql } from "drizzle-orm";

import { stars } from "../../db/schema";
import type { Db } from "../helpers/db";

/** What the star was put on. */
type StarredType = "folder" | "page";

/** Which of these pages or folders the user has starred. The ids go in as one parameter, however many there are. */
export async function starredItems(
  db: Db,
  userId: string,
  { ids, type }: { readonly ids: readonly string[]; readonly type: StarredType },
): Promise<ReadonlySet<string>> {
  const rows = await db
    .select({ id: stars.itemId })
    .from(stars)
    .where(
      and(
        eq(stars.userId, userId),
        eq(stars.itemType, type),
        sql`${stars.itemId} in (select value from jsonb_array_elements_text(${JSON.stringify(ids)}))`,
      ),
    );
  return new Set(rows.map(({ id }) => id));
}
