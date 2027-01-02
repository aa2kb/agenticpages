import { and, eq, sql } from "drizzle-orm";
import type { Context } from "hono";

import { folderMembers, folders, siteShares, sites } from "../../db/schema";
import type { AccessCtx } from "../services/permissions";
import type { WsAccess } from "../services/workspaces";
import type { AppEnv } from "../types";
import { values } from "./values";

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

/** Load the caller's folder and page grants, with the page grants limited to these pages when given. */

export async function directoryAccess(
  c: Context<AppEnv>,
  ws: WsAccess,
  ids?: string[],
): Promise<AccessCtx> {
  const db = c.get("db");
  const userId = c.get("user").id;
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
