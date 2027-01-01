import { sql } from "drizzle-orm";

import type { Db } from "../helpers/db";

/** Recomputes file count and total size from the file rows. */
export async function recalcTotals(db: Db, versionId: string): Promise<void> {
  await db.execute(sql`update versions set
    file_count = (select count(*) from files where version_id = ${versionId}),
    total_size = (select coalesce(sum(size), 0) from files where version_id = ${versionId})
    where id = ${versionId}`);
}
