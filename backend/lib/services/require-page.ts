import { and, eq } from "drizzle-orm";
import type { Context } from "hono";

import type { Site, Workspace } from "../../db/schema";
import { sites, workspaces } from "../../db/schema";
import { forbidden, notFound } from "../helpers/errors";
import type { AppEnv } from "../types";
import type { AccessCtx, PageRole } from "./permissions";
import { atLeast, loadAccess, openFolderId, policyColumns, roleFor } from "./permissions";

/** Resolve the page and enforce the minimum role. `folderId` is null when the caller cannot open the folder. */
export async function requirePage(
  c: Context<AppEnv>,
  id: string,
  min: PageRole = "view",
): Promise<{
  site: Site;
  role: Exclude<PageRole, "none">;
  workspace: Workspace | null;
  access: AccessCtx;
}> {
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

  return {
    access,
    site: { ...site, folderId: openFolderId(access, site.folderId) },
    role,
    workspace: ws,
  };
}
