import { and, eq, inArray } from "drizzle-orm";

import type { FileRow } from "../../db/schema";
import { files } from "../../db/schema";
import type { Db } from "../helpers/db";

/** Find files only within the requested version, keyed by path. */

export async function findFiles(
  db: Db,
  versionId: string,
  paths: string[],
): Promise<Map<string, FileRow>> {
  if (paths.length === 0) return new Map();
  const rows = await db
    .select()
    .from(files)
    .where(and(eq(files.versionId, versionId), inArray(files.path, paths)));
  return new Map(rows.map((r) => [r.path, r]));
}
