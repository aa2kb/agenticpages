/**
 * Who may do what with a page (docs/features/team-workspaces.md). One place, used by the API, the viewer and the
 * site host, so a page is never open in one and closed in another.
 *
 * Roles, weakest first: none < view < comment < edit < manage.
 * - manage: the page owner and platform admins. Workspace admins manage pages outside other members’ personal drives.
 * - edit: folder or drive editors (and the folder's owner).
 * - view: folder or drive viewers, and workspace administrators in someone else's Personal Drive.
 * - an invited email (site_shares): its own role, view or comment.
 * - the page's audience (`accessLevel` other than private): `audienceRole`.
 * Archived pages are closed to everyone but editors and managers.
 */
import { and, isNull, eq, getTableColumns, inArray, sql } from "drizzle-orm";

import {
  folderMembers,
  folders,
  siteShares,
  sites,
  users,
  workspaceMembers,
  workspaces,
} from "../../db/schema";
import type { Site, Workspace } from "../../db/schema";
import type { Db } from "../helpers/db";

export type PageRole = "none" | "view" | "comment" | "edit" | "manage";
export const ROLE_RANK: Record<PageRole, number> = {
  none: 0,
  view: 1,
  comment: 2,
  edit: 3,
  manage: 4,
};
/** Check whether a page role grants the requested access level. */
export const atLeast = (role: PageRole, min: PageRole) => ROLE_RANK[role] >= ROLE_RANK[min];
const max = (a: PageRole, b: PageRole): PageRole => (ROLE_RANK[a] >= ROLE_RANK[b] ? a : b);

export type WsRole = "owner" | "admin" | "member";

/** Who is asking. `email` alone (site host cookie, reader cookie) is enough: members are found by email. */
export type Who = {
  inviteRole?: "view" | "comment" | undefined;
  userId?: string | null;
  email?: string | null;
  platformAdmin?: boolean;
};

/** Everything needed to work out roles for the pages of one workspace, loaded once. */
export type AccessCtx = {
  userId: string | null;
  email: string | null;
  platformAdmin: boolean;
  workspace: Workspace | null;
  wsRole: WsRole | null;
  /** Personal drives and subfolders owned by someone else, even for workspace administrators. */
  otherPersonal: Set<string>;
  /** folderId -> parentId */
  folderParents: Map<string, string | null>;
  /** folderId -> role from folder_members or ownership */
  folderRoles: Map<string, "edit" | "view">;
  /** siteId -> role from an invitation by email */
  shareRoles: Map<string, "view" | "comment">;
};

/** Extract the domain used to match workspace accounts. */
export const emailDomain = (email: string | null | undefined) =>
  email ? (email.toLowerCase().split("@")[1] ?? null) : null;

async function userIdForEmail(db: Db, email: string): Promise<string | null> {
  const [u] = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.email, email.toLowerCase()), isNull(users.deletedAt)))
    .limit(1);
  return u?.id ?? null;
}

/** Load the workspace grants needed to evaluate page and folder access. */
export async function loadAccess(
  db: Db,
  workspace: Workspace | null,
  who: Who,
  siteIds?: string[],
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
  const grants = email
    ? siteIds
      ? and(
          eq(siteShares.email, email),
          inArray(siteShares.siteId, siteIds.length > 0 ? siteIds : ["-"]),
        )
      : workspace
        ? and(eq(siteShares.email, email), eq(sites.workspaceId, workspace.id))
        : eq(siteShares.email, email)
    : undefined;
  const [[membership], visibleFolders, folderGrants, invitations] = await Promise.all([
    workspace && userId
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
      : [],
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
  for (const f of visibleFolders) {
    if (f.personal && f.ownerId !== userId) ctx.otherPersonal.add(f.id);
    ctx.folderParents.set(f.id, f.parentId);
    if (f.ownerId === userId) ctx.folderRoles.set(f.id, "edit");
  }
  for (const r of folderGrants) {
    if (ctx.folderRoles.get(r.folderId) !== "edit") {
      ctx.folderRoles.set(r.folderId, r.role === "editor" ? "edit" : "view");
    }
  }
  for (const r of invitations) ctx.shareRoles.set(r.siteId, r.role);
  return ctx;
}

/** The folder's role for the caller: its own, or its drive's (subfolders inherit). */
export function folderRole(ctx: AccessCtx, folderId: string | null): PageRole {
  if (!folderId || ctx.otherPersonal.has(folderId)) return "none";
  let role: PageRole = "none";
  for (
    let id: string | null | undefined = folderId, depth = 0;
    id && depth < 3;
    id = ctx.folderParents.get(id), depth++
  ) {
    const r = ctx.folderRoles.get(id);
    if (r) role = max(role, r);
  }
  return role;
}

/** Workspace administration is a read grant on other Personal Drives, never a folder membership. */
export const isWorkspaceAdmin = (role: WsRole | null) => role === "owner" || role === "admin";

/** The caller's role on one page, from a loaded context. */
export function roleFor(
  ctx: AccessCtx,
  site: Pick<
    Site,
    | "id"
    | "ownerId"
    | "status"
    | "accessLevel"
    | "audienceRole"
    | "folderId"
    | "archivedAt"
    | "workspaceId"
  >,
): PageRole {
  if (site.status !== "active") return "none";
  if (ctx.platformAdmin || (ctx.userId && ctx.userId === site.ownerId)) return "manage";
  const personal = site.folderId && ctx.otherPersonal.has(site.folderId);
  const admin = isWorkspaceAdmin(ctx.wsRole) && ctx.workspace?.id === site.workspaceId;
  if (!personal && admin) return "manage";
  // Keep explicit page invitations and audience permissions independent of the drive.
  let role: PageRole = admin ? "view" : "none";
  if (ctx.wsRole) role = max(role, folderRole(ctx, site.folderId));
  if (site.archivedAt) return atLeast(role, "edit") ? role : "none";
  const ws = ctx.workspace;
  const sameDomain = Boolean(
    ws?.domainVerifiedAt && ws.domain && emailDomain(ctx.email) === ws.domain,
  );
  // Client access off: nobody outside the workspace and its domain gets in, whatever the page says.
  if (ws && !ws.clientAccess && !ctx.wsRole && !sameDomain) return role;
  const share = ctx.shareRoles.get(site.id);
  if (share) role = max(role, share);
  const audience: PageRole = site.audienceRole;
  switch (site.accessLevel) {
    case "public": {
      role = max(role, audience);
      break;
    }
    case "gated": {
      if (ctx.email || ctx.userId) role = max(role, audience);
      break;
    }
    case "workspace": {
      if (ctx.wsRole) role = max(role, audience);
      break;
    }
    case "domain": {
      if (ctx.wsRole || (sameDomain && ws?.domainSharing)) role = max(role, audience);
      break;
    }
    case "private": {
      break;
    }
  }
  return role;
}

// A permission check runs for each source asset. Do not read logo bytes here.
export const policyColumns = { ...getTableColumns(workspaces), headerLogo: sql<null>`NULL` };
/** The caller's role on one page (loads what it needs). */
export async function pageRole(
  db: Db,
  site: Site,
  who: Who,
  loadedWorkspace?: Workspace | null,
): Promise<PageRole> {
  let ws = loadedWorkspace ?? null;
  if (loadedWorkspace === undefined && site.workspaceId) {
    [ws = null] = await db
      .select(policyColumns)
      .from(workspaces)
      .where(eq(workspaces.id, site.workspaceId))
      .limit(1);
  }
  const ctx = await loadAccess(db, ws, who, [site.id]);
  const role = roleFor(ctx, site);
  // An email link never inherits account, drive or workspace privileges.
  if (who.inviteRole) {
    return role === "none" || site.archivedAt ? "none" : (ctx.shareRoles.get(site.id) ?? "none");
  }
  return role;
}

/** Pages the caller can open in a workspace, with their role. Personal pages keep their individual audience. */
export async function visiblePages(db: Db, ctx: AccessCtx, extra?: ReturnType<typeof sql>) {
  if (!ctx.workspace) return [];
  const rows = await db
    .select()
    .from(sites)
    .where(and(eq(sites.workspaceId, ctx.workspace.id), eq(sites.status, "active"), extra));
  return rows.map((s) => ({ site: s, role: roleFor(ctx, s) })).filter((r) => r.role !== "none");
}
