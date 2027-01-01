import { eq } from "drizzle-orm";

import type { Site } from "../../db/schema";
import { workspaces } from "../../db/schema";
import type { Db } from "../helpers/db";
import { privateRequest } from "./private-request";

/** Resolve the site and workspace measurement settings for this request. */
export async function policy(
  db: Db,
  site: Site,
  req: Request,
): Promise<{ enabled: boolean; detail: boolean }> {
  if (!site.analyticsEnabled || privateRequest(req)) return { enabled: false, detail: false };
  if (!site.workspaceId) return { enabled: true, detail: false };
  const [ws] = await db
    .select({ enabled: workspaces.analyticsEnabled, detail: workspaces.detailedAnalytics })
    .from(workspaces)
    .where(eq(workspaces.id, site.workspaceId));
  return { enabled: ws?.enabled === true, detail: ws?.enabled === true && ws.detail };
}
