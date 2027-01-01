import { eq, getTableColumns, sql } from "drizzle-orm";

import type { Site, Workspace } from "../../db/schema";
import { workspaces } from "../../db/schema";
import type { Db } from "../helpers/db";
import { loadAccess } from "./load-access";
import type { PageRole, Who } from "./page-roles";
import { roleFor } from "./role-for";

// A permission check runs for each source asset. Do not read logo bytes here.
export const policyColumns = { ...getTableColumns(workspaces), headerLogo: sql<null>`NULL` };
/** The caller's role on one page (loads what it needs). */
export async function pageRole(
  db: Db,
  site: Site,

  { loadedWorkspace, ...who }: Who & { loadedWorkspace?: Workspace | null },
): Promise<PageRole> {
  let ws = loadedWorkspace ?? null;
  if (loadedWorkspace === undefined && site.workspaceId) {
    [ws = null] = await db
      .select(policyColumns)
      .from(workspaces)
      .where(eq(workspaces.id, site.workspaceId))
      .limit(1);
  }
  const ctx = await loadAccess(db, ws, { ...who, siteIds: [site.id] });
  const role = roleFor(ctx, site);
  // An email link never inherits account, drive or workspace privileges.
  if (who.inviteRole) {
    return role === "none" || site.archivedAt ? "none" : (ctx.shareRoles.get(site.id) ?? "none");
  }
  return role;
}
