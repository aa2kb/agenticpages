import type { SQL } from "drizzle-orm";
import { and, asc, eq, getTableColumns, inArray, min, sql } from "drizzle-orm";

import {
  comments,
  pageInvites,
  pageVisits,
  siteShares,
  sites,
  viewerActivity,
} from "../../db/schema";
import type { Db } from "../helpers/db";
import { countedComment } from "./counted-comment";

type Share = typeof siteShares.$inferSelect & { usedAt: Date | null };
type Seen = { email: string; siteId: string; at: Date | null };
export type VisitorRecords = {
  shares: Share[];
  visits: (typeof pageVisits.$inferSelect)[];
  /** The first verified visit of each person to each page. Kept even when analytics is off. */
  marks: Seen[];
  cms: { email: string; siteId: string; createdAt: Date }[];
};

/** Invitations (oldest first), visits, first-visit marks and counted comments on the pages in scope. */
export async function visitorRecords(db: Db, pages: SQL | undefined): Promise<VisitorRecords> {
  const scope = db.select({ id: sites.id }).from(sites).where(pages);
  const markEmail = sql<string>`lower(${viewerActivity.email})`;
  const counted = sql.raw(countedComment("comments"));
  const [shares, visits, marks, cms] = await Promise.all([
    db
      .select({ ...getTableColumns(siteShares), usedAt: pageInvites.usedAt })
      .from(siteShares)
      .leftJoin(pageInvites, eq(pageInvites.shareId, siteShares.id))
      .where(inArray(siteShares.siteId, scope))
      .orderBy(asc(siteShares.createdAt), asc(siteShares.id)),
    db.select().from(pageVisits).where(inArray(pageVisits.siteId, scope)),
    db
      .select({
        email: markEmail,
        siteId: viewerActivity.siteId,
        at: min(viewerActivity.verifiedAt),
      })
      .from(viewerActivity)
      .where(inArray(viewerActivity.siteId, scope))
      .groupBy(markEmail, viewerActivity.siteId),
    db
      .select({
        email: sql<string>`lower(${comments.authorEmail})`,
        siteId: comments.siteId,
        createdAt: comments.createdAt,
      })
      .from(comments)
      .where(and(inArray(comments.siteId, scope), counted)),
  ]);
  return { shares, visits, marks, cms };
}
