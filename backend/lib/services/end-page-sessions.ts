import type { SQL } from "drizzle-orm";
import { sql } from "drizzle-orm";

import { sites } from "../../db/schema";
import type { Db } from "../helpers/db";

/** End every open viewer session on the matching pages. The pages did not change, so they keep their edit time. */
export async function endPageSessions(db: Db, pages: SQL): Promise<void> {
  await db
    .update(sites)
    .set({ viewerEpoch: sql`${sites.viewerEpoch} + 1`, updatedAt: sites.updatedAt })
    .where(pages);
}
