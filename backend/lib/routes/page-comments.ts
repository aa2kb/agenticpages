import { and, desc, isNull, sql } from "drizzle-orm";

import { comments } from "../../db/schema";
import type { Comment } from "../../db/schema";
import type { Db } from "../helpers/db";

/** Load non-deleted comments for a batch of visible sites. */

export async function pageComments(db: Db, siteIds: string[]): Promise<Comment[]> {
  if (siteIds.length === 0) return [];
  return db
    .select()
    .from(comments)
    .where(
      and(
        sql`${comments.siteId} in (select value from jsonb_array_elements_text(${JSON.stringify(siteIds)}))`,
        isNull(comments.deletedAt),
      ),
    )
    .orderBy(desc(comments.createdAt));
}
