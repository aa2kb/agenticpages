import type { SQL } from "drizzle-orm";
import { and, eq, sql } from "drizzle-orm";

import { sites } from "../../db/schema";

/** Restrict reporting to active workspace pages and respect personal drives. */

export function reportScope(workspaceId: string, userId: string): SQL | undefined {
  return and(
    eq(sites.workspaceId, workspaceId),
    eq(sites.status, "active"),
    sql`NOT EXISTS (SELECT 1 FROM folders f WHERE f.id=${sites.folderId} AND f.personal=1 AND f.owner_id<>${userId})`,
  );
}
