import { sql } from "drizzle-orm";

import type { Site } from "../../db/schema";
import type { Db } from "../helpers/db";
import { newId } from "../helpers/ids";

/**
 * Remember that a person outside the team opened this page, once and without anything else. Visitors needs it to call
 * them active when analytics is off.
 */
export async function markFirstVisit(
  db: Db,
  { id, workspaceId }: Pick<Site, "id" | "workspaceId">,
  email: string,
): Promise<void> {
  await db.execute(sql`INSERT INTO viewer_activity (id,email,site_id,verified_at)
    SELECT ${newId("va")},${email},${id},${Date.now()}
    WHERE NOT EXISTS (SELECT 1 FROM viewer_activity WHERE site_id=${id} AND email=${email})
      AND NOT EXISTS (SELECT 1 FROM workspace_members WHERE workspace_id=${workspaceId} AND lower(email)=${email})`);
}
