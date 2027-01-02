import { and, eq, inArray, sql } from "drizzle-orm";

import { comments, pageVisits, siteShares, sites } from "../../db/schema";
import type { Db } from "../helpers/db";
import { countedComment } from "./counted-comment";
import { reportScope } from "./report-scope";

export type DetailRows = {
  visits: (typeof pageVisits.$inferSelect)[];
  shares: Pick<typeof siteShares.$inferSelect, "siteId" | "createdAt" | "role">[];
  cms: (typeof comments.$inferSelect)[];
};
/** Load visits, shares and comments for one address within the caller’s page scope. */

export async function visitorDetails(
  db: Db,
  email: string,
  { workspaceId, userId, site }: { workspaceId: string; userId: string; site: string | undefined },
): Promise<DetailRows> {
  const ids = db
    .select({ id: sites.id })
    .from(sites)
    .where(reportScope(workspaceId, userId, site));
  const counted = sql.raw(countedComment("comments"));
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
        and(eq(sql`lower(${comments.authorEmail})`, email), inArray(comments.siteId, ids), counted),
      )
      .orderBy(sql`${comments.createdAt} desc`),
  ]);

  return { visits, shares, cms };
}
