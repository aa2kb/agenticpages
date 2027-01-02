import { and, desc, eq, isNull, ne, sql } from "drizzle-orm";

import { siteShares, sites, workspaces } from "../../db/schema";
import type { Site, User, Workspace } from "../../db/schema";
import type { Db } from "../helpers/db";
import type { PageRole } from "./page-roles";
import { roleFor } from "./role-for";

/** A page of a workspace the caller is not in, that somebody there shared with them personally. */
export type ExternalPage = { site: Site; role: PageRole; workspace: Workspace };

/** What one invitation gives to a person outside the page's workspace. */
function guestRole(
  user: User,
  { site, workspace, share }: { site: Site; workspace: Workspace; share: "view" | "comment" },
): PageRole {
  return roleFor(
    {
      userId: user.id,
      email: user.email.toLowerCase(),
      platformAdmin: false,
      workspace,
      wsRole: null,
      otherPersonal: new Set(),
      folderParents: new Map(),
      folderRoles: new Map(),
      shareRoles: new Map([[site.id, share]]),
    },
    site,
  );
}

/** Pages shared with the caller from workspaces they are not a member of. Public pages do not count. */
export async function externalPages(db: Db, user: User): Promise<ExternalPage[]> {
  const rows = await db
    .select({ site: sites, workspace: workspaces, share: siteShares.role })
    .from(siteShares)
    .innerJoin(sites, eq(sites.id, siteShares.siteId))
    .innerJoin(workspaces, eq(workspaces.id, sites.workspaceId))
    .where(
      and(
        eq(siteShares.email, user.email.toLowerCase()),
        ne(sites.ownerId, user.id),
        eq(sites.status, "active"),
        isNull(sites.archivedAt),
        sql`not exists (select 1 from workspace_members wm where wm.workspace_id = ${workspaces.id}
          and wm.user_id = ${user.id} and wm.status = 'active')`,
      ),
    )
    .orderBy(desc(sites.updatedAt), sites.id);
  return rows
    .map(({ site, workspace, share }) => ({
      site,
      workspace,
      role: guestRole(user, { site, workspace, share }),
    }))
    .filter(({ role }) => role !== "none");
}
