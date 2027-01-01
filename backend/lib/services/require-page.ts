import { and, eq } from "drizzle-orm";
import type { Context } from "hono";

import type { Site, Workspace } from "../../db/schema";
import { sites, workspaces } from "../../db/schema";
import { forbidden, notFound } from "../helpers/errors";
import type { AppEnv } from "../types";
import type { PageRole, AccessCtx } from "./permissions";
import { atLeast, isWorkspaceAdmin, loadAccess, policyColumns, roleFor } from "./permissions";

function visibleSite(site: Site, access: AccessCtx): Site {
  // A page link does not disclose the owner's private folder.
  if (
    site.folderId &&
    access.otherPersonal.has(site.folderId) &&
    !isWorkspaceAdmin(access.wsRole)
  ) {
    site.folderId = null;
  }

  return site;
}
/** Resolve the page and enforce the minimum role. */
export async function requirePage(
  c: Context<AppEnv>,
  id: string,
  min: PageRole = "view",
): Promise<{ site: Site; role: Exclude<PageRole, "none">; workspace: Workspace | null }> {
  const user = c.get("user");
  const [site] = await c
    .get("db")
    .select()
    .from(sites)
    .where(and(eq(sites.id, id), eq(sites.status, "active")))
    .limit(1);
  if (!site) throw notFound("No such site");
  const db = c.get("db");
  let ws: Workspace | null = null;
  if (site.workspaceId) {
    [ws = null] = await db
      .select(policyColumns)
      .from(workspaces)
      .where(eq(workspaces.id, site.workspaceId))
      .limit(1);
  }
  const access = await loadAccess(db, ws, {
    userId: user.id,
    email: user.email,
    platformAdmin: user.isAdmin,
    siteIds: [site.id],
  });
  const role = roleFor(access, site);
  if (role === "none") throw notFound("No such site");
  if (!atLeast(role, min) && !access.wsRole && atLeast(min, "edit")) throw notFound("No such site");
  if (!atLeast(role, min)) {
    throw forbidden(
      min === "manage" ? "Only page managers can do this" : "You can't change this page",
    );
  }

  return { site: visibleSite(site, access), role, workspace: ws };
}
