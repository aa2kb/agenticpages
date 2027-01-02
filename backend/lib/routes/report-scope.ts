import type { SQL } from "drizzle-orm";
import { and, eq, sql } from "drizzle-orm";

import { sites } from "../../db/schema";

/** Restrict reporting to active workspace pages, respect personal drives and keep one page when asked. */

export function reportScope(workspaceId: string, userId: string, site?: string): SQL | undefined {
  return and(
    eq(sites.workspaceId, workspaceId),
    eq(sites.status, "active"),
    sql`NOT EXISTS (SELECT 1 FROM folders f WHERE f.id=${sites.folderId} AND f.personal=1 AND f.owner_id<>${userId})`,
    site === undefined ? undefined : eq(sites.id, site),
  );
}
