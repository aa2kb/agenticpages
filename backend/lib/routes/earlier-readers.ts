import type { SQL } from "drizzle-orm";
import { and, inArray, lt, sql } from "drizzle-orm";
import { union } from "drizzle-orm/pg-core";

import { pageVisits, sites, viewerActivity } from "../../db/schema";
import type { Db } from "../helpers/db";

/**
 * Everyone with a verified visit to one of these pages before a moment. A reader in this list is a repeat reader, and
 * any other reader of the period is new.
 */
export async function earlierReaders(
  db: Db,
  pages: SQL | undefined,
  before: Date,
): Promise<Set<string>> {
  const scope = db.select({ id: sites.id }).from(sites).where(pages);
  const found = await union(
    db
      .select({ email: sql<string>`lower(${pageVisits.email})` })
      .from(pageVisits)
      .where(and(inArray(pageVisits.siteId, scope), lt(pageVisits.firstAt, before))),
    db
      .select({ email: sql<string>`lower(${viewerActivity.email})` })
      .from(viewerActivity)
      .where(and(inArray(viewerActivity.siteId, scope), lt(viewerActivity.verifiedAt, before))),
  );
  return new Set(found.map((row) => row.email));
}
