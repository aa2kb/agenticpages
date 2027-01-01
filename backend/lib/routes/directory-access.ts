import { and, eq, ne, sql } from "drizzle-orm";
import type { Context } from "hono";

import { folderMembers, folders, siteShares, sites } from "../../db/schema";
import type { Db } from "../helpers/db";
import type { AccessCtx } from "../services/permissions";
import type { WsAccess } from "../services/workspaces";
import type { AppEnv } from "../types";
import { values } from "./values";

async function hasPrivatePages(db: Db, ws: WsAccess, userId: string): Promise<boolean> {
  const [other] = await db
    .select({ id: sites.id })
    .from(sites)
    .innerJoin(folders, eq(folders.id, sites.folderId))
    .where(
      and(
        eq(sites.workspaceId, ws.workspace.id),
        eq(folders.personal, true),
        ne(folders.ownerId, userId),
        eq(sites.status, "active"),
      ),
    )
    .limit(1);

  return Boolean(other);
}
type TreeNode = {
  id: string;
  parent: string | null;
  owner: string;
  personal: boolean;
  role: string | null;
};
type PageGrant = { id: string; role: "view" | "comment" };
function buildAccess(
  ws: WsAccess,
  { userId, email }: { userId: string; email: string },
  { tree, grants }: { tree: TreeNode[]; grants: PageGrant[] },
): AccessCtx {
  const folderRoles: AccessCtx["folderRoles"] = new Map();
  for (const folderRow of tree) {
    if (folderRow.owner === userId || folderRow.role === "editor") {
      folderRoles.set(folderRow.id, "edit");
    } else if (folderRow.role === "viewer") folderRoles.set(folderRow.id, "view");
  }
  return {
    workspace: ws.workspace,
    wsRole: ws.role,
    userId,
    email,
    platformAdmin: false,
    folderRoles,
    otherPersonal: new Set(tree.filter((f) => f.personal && f.owner !== userId).map((f) => f.id)),
    folderParents: new Map(tree.map((f) => [f.id, f.parent])),
    shareRoles: new Map(grants.map((g) => [g.id, g.role])),
  };
}

// resolveWorkspace already established active membership. Load just the grants
// needed by roleFor, in parallel, with no per-page membership lookups.

/** Batch folder and page grants unless the administrator has unrestricted access. */

export async function directoryAccess(
  c: Context<AppEnv>,
  ws: WsAccess,
  ids?: string[],
): Promise<AccessCtx | null> {
  const db = c.get("db");
  const userId = c.get("user").id;
  // Skip page grants for admins only when no other member has personal pages.

  if (ws.admin && !ids && !(await hasPrivatePages(db, ws, userId))) return null;
  const email = c.get("user").email.toLowerCase();
  const [tree, grants] = await Promise.all([
    db
      .select({
        id: folders.id,
        parent: folders.parentId,
        owner: folders.ownerId,
        personal: folders.personal,
        role: folderMembers.role,
      })
      .from(folders)
      .leftJoin(
        folderMembers,
        and(eq(folderMembers.folderId, folders.id), eq(folderMembers.userId, userId)),
      )
      .where(eq(folders.workspaceId, ws.workspace.id)),
    db
      .select({ id: siteShares.siteId, role: siteShares.role })
      .from(siteShares)
      .innerJoin(sites, eq(sites.id, siteShares.siteId))
      .where(
        and(
          eq(sites.workspaceId, ws.workspace.id),
          eq(siteShares.email, email),
          ids ? sql`${siteShares.siteId} in ${values(ids)}` : undefined,
        ),
      ),
  ]);

  return buildAccess(ws, { userId, email }, { tree, grants });
}
