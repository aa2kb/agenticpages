import { and, eq, inArray } from "drizzle-orm";

import { files, versions } from "../../db/schema";
import type { Db } from "../helpers/db";

const HASHES_PER_QUERY = 90;

/** For each hash, a file row of this site that already stores it (so its bytes are in R2). */
export async function knownBlobs(
  db: Db,
  siteId: string,
  hashes: string[],
): Promise<Map<string, { size: number; contentType: string }>> {
  const found = new Map<string, { size: number; contentType: string }>();
  const unique = [...new Set(hashes)];
  for (let i = 0; i < unique.length; i += HASHES_PER_QUERY) {
    const rows = await db
      .selectDistinctOn([files.hash], {
        hash: files.hash,
        size: files.size,
        contentType: files.contentType,
      })
      .from(files)
      .innerJoin(versions, eq(versions.id, files.versionId))
      .where(
        and(
          eq(versions.siteId, siteId),
          inArray(files.hash, unique.slice(i, i + HASHES_PER_QUERY)),
        ),
      )
      .orderBy(files.hash, files.id);
    for (const row of rows) found.set(row.hash, { size: row.size, contentType: row.contentType });
  }
  return found;
}
