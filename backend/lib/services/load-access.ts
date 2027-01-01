import { and, eq, inArray, isNull } from "drizzle-orm";
import type { SQL } from "drizzle-orm";

import type { Workspace } from "../../db/schema";
import {
  folderMembers,
  folders,
  siteShares,
  sites,
  users,
  workspaceMembers,
} from "../../db/schema";
import type { Db } from "../helpers/db";
import type { AccessCtx, Who } from "./page-roles";

async function userIdForEmail(db: Db, email: string): Promise<string | null> {
  const [account] = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.email, email.toLowerCase()), isNull(users.deletedAt)))
    .limit(1);
  return account?.id ?? null;
}

function shareFilter(
  email: string | null,
  workspace: Workspace | null,
  siteIds: string[] | undefined,
): SQL | undefined {
  if (!email) return undefined;
  if (siteIds) {
    return and(
      eq(siteShares.email, email),
      inArray(siteShares.siteId, siteIds.length > 0 ? siteIds : ["-"]),
    );
  }
  if (workspace) return and(eq(siteShares.email, email), eq(sites.workspaceId, workspace.id));
  return eq(siteShares.email, email);
}
async function membershipFor(
  db: Db,
  { workspace, userId }: AccessCtx,
): Promise<{ role: AccessCtx["wsRole"] }[]> {
  return workspace && userId
    ? db
        .select({ role: workspaceMembers.role })
        .from(workspaceMembers)
        .where(
          and(
            eq(workspaceMembers.workspaceId, workspace.id),
            eq(workspaceMembers.userId, userId),
            eq(workspaceMembers.status, "active"),
          ),
        )
        .limit(1)
    : [];
}
async function populateAccess(
  db: Db,
  ctx: AccessCtx,
  siteIds: string[] | undefined,
): Promise<void> {
  const { workspace, userId, email } = ctx;
  const grants = shareFilter(email, workspace, siteIds);
  const [[membership], visibleFolders, folderGrants, invitations] = await Promise.all([
    membershipFor(db, ctx),
    workspace && userId
      ? db
          .select({
            id: folders.id,
            parentId: folders.parentId,
            ownerId: folders.ownerId,
            personal: folders.personal,
          })
          .from(folders)
          .where(eq(folders.workspaceId, workspace.id))
      : [],
    workspace && userId
      ? db
          .select({ folderId: folderMembers.folderId, role: folderMembers.role })
          .from(folderMembers)
          .innerJoin(folders, eq(folders.id, folderMembers.folderId))
          .where(and(eq(folders.workspaceId, workspace.id), eq(folderMembers.userId, userId)))
      : [],
    grants
      ? db
          .select({ siteId: siteShares.siteId, role: siteShares.role })
          .from(siteShares)
          .innerJoin(sites, eq(sites.id, siteShares.siteId))
          .where(grants)
      : [],
  ]);

  ctx.wsRole = membership?.role ?? null;
  applyFolderGrants(ctx, visibleFolders, folderGrants);
  for (const grant of invitations) ctx.shareRoles.set(grant.siteId, grant.role);
}
function applyFolderGrants(
  ctx: AccessCtx,
  visibleFolders: {
    id: string;
    parentId: string | null;
    ownerId: string | null;
    personal: boolean;
  }[],
  folderGrants: { folderId: string; role: string }[],
): void {
  const { userId } = ctx;
  for (const visibleFolder of visibleFolders) {
    if (visibleFolder.personal && visibleFolder.ownerId !== userId) {
      ctx.otherPersonal.add(visibleFolder.id);
    }
    ctx.folderParents.set(visibleFolder.id, visibleFolder.parentId);
    if (visibleFolder.ownerId === userId) ctx.folderRoles.set(visibleFolder.id, "edit");
  }
  for (const grant of folderGrants) {
    if (ctx.folderRoles.get(grant.folderId) !== "edit") {
      ctx.folderRoles.set(grant.folderId, grant.role === "editor" ? "edit" : "view");
    }
  }
}
/** Load the workspace grants needed to evaluate page and folder access. */
export async function loadAccess(
  db: Db,
  workspace: Workspace | null,

  { siteIds, ...who }: Who & { siteIds?: string[] },
): Promise<AccessCtx> {
  const email = who.email?.toLowerCase() ?? null;
  const userId = who.userId ?? (email ? await userIdForEmail(db, email) : null);
  const ctx: AccessCtx = {
    userId,
    email,
    platformAdmin: Boolean(who.platformAdmin),
    workspace,
    wsRole: null,
    otherPersonal: new Set(),
    folderParents: new Map(),
    folderRoles: new Map(),
    shareRoles: new Map(),
  };

  await populateAccess(db, ctx, siteIds);
  return ctx;
}
