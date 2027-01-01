import { and, inArray, isNotNull, isNull, sql } from "drizzle-orm";

import { comments } from "../../db/schema";
import type { Db } from "../helpers/db";

/** Counts used by insights: comments per author email on a set of pages. */
export async function commentCountsByEmail(
  db: Db,
  siteIds: string[],
): Promise<Map<string, number>> {
  if (siteIds.length === 0) return new Map<string, number>();
  const rows = await db
    .select({ email: sql<string>`lower(${comments.authorEmail})`, n: sql<number>`count(*)` })
    .from(comments)
    .where(
      and(
        inArray(comments.siteId, siteIds),
        isNull(comments.deletedAt),
        isNotNull(comments.authorEmail),
      ),
    )
    .groupBy(sql`lower(${comments.authorEmail})`);
  return new Map(rows.map((r) => [r.email, r.n]));
}
