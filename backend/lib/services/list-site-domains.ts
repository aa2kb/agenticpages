import { and, asc, eq } from "drizzle-orm";

import type { Domain } from "../../db/schema";
import { domains } from "../../db/schema";
import type { Db } from "../helpers/db";

/** A site's domains. Rows hidden by their owner (an old approval-era behaviour) are not shown. */
export async function listSiteDomains(db: Db, siteId: string): Promise<Domain[]> {
  return db
    .select()
    .from(domains)
    .where(and(eq(domains.siteId, siteId), eq(domains.deletedByUser, false)))
    .orderBy(asc(domains.createdAt), asc(domains.id));
}
