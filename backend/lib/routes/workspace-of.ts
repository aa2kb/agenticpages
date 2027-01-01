import { eq } from "drizzle-orm";

import { workspaces } from "../../db/schema";
import type { Site, Workspace } from "../../db/schema";
import type { Db } from "../helpers/db";

/** Look up a site's workspace for the viewer. */
export async function workspaceOf(
  db: Db,
  site: Pick<Site, "workspaceId">,
): Promise<Workspace | null> {
  if (!site.workspaceId) return null;
  const [ws] = await db
    .select()
    .from(workspaces)
    .where(eq(workspaces.id, site.workspaceId))
    .limit(1);
  return ws ?? null;
}
