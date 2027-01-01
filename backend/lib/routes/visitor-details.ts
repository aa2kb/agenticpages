import { and, eq, inArray, isNull, sql } from "drizzle-orm";

import { comments, pageVisits, siteShares, sites } from "../../db/schema";
import type { Db } from "../helpers/db";
import { reportScope } from "./report-scope";

type DetailRows = {
  visits: (typeof pageVisits.$inferSelect)[];
  shares: Pick<typeof siteShares.$inferSelect, "siteId" | "createdAt" | "role">[];
  cms: (typeof comments.$inferSelect)[];
};
/** Load visits, shares and comments for one address within the caller’s page scope. */

export async function visitorDetails(
  db: Db,
  email: string,
  { workspaceId, userId }: { workspaceId: string; userId: string },
): Promise<DetailRows> {
  const ids = db.select({ id: sites.id }).from(sites).where(reportScope(workspaceId, userId));
  const [visits, shares, cms] = await Promise.all([
    db
      .select()
      .from(pageVisits)
      .where(and(eq(pageVisits.email, email), inArray(pageVisits.siteId, ids))),
    db
      .select({
        siteId: siteShares.siteId,
        createdAt: siteShares.createdAt,
        role: siteShares.role,
      })
      .from(siteShares)
      .where(and(eq(sql`lower(${siteShares.email})`, email), inArray(siteShares.siteId, ids))),
    db
      .select()
      .from(comments)
      .where(
        and(
          eq(sql`lower(${comments.authorEmail})`, email),
          inArray(comments.siteId, ids),
          isNull(comments.deletedAt),
        ),
      )
      .orderBy(sql`${comments.createdAt} desc`),
  ]);

  return { visits, shares, cms };
}
