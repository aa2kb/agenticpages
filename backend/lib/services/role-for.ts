import type { Site } from "../../db/schema";
import { emailDomain } from "./email-domain";
import { folderRole } from "./folder-role";
import { maxRole } from "./max-role";
import type { AccessCtx, PageRole } from "./page-roles";
import { atLeast } from "./page-roles";
import { isWorkspaceAdmin } from "./workspace-admin";

type PagePolicy = Pick<
  Site,
  | "id"
  | "ownerId"
  | "status"
  | "accessLevel"
  | "audienceRole"
  | "folderId"
  | "archivedAt"
  | "workspaceId"
>;
function domainAccess(ctx: AccessCtx, options: { sameDomain: boolean }): boolean {
  return Boolean(ctx.wsRole ?? (options.sameDomain && ctx.workspace?.domainSharing));
}
function audienceGrant(
  ctx: AccessCtx,
  site: PagePolicy,
  options: { sameDomain: boolean },
): PageRole {
  const audience = site.audienceRole;
  switch (site.accessLevel) {
    case "public": {
      return audience;
    }
    case "gated": {
      return ctx.email || ctx.userId ? audience : "none";
    }
    case "workspace": {
      return ctx.wsRole ? audience : "none";
    }
    case "domain": {
      return domainAccess(ctx, options) ? audience : "none";
    }
    case "private": {
      return "none";
    }
  }
}
function sharedAccess(ctx: AccessCtx, site: PagePolicy, role: PageRole): PageRole {
  const ws = ctx.workspace;
  const sameDomain = Boolean(
    ws?.domainVerifiedAt && ws.domain && emailDomain(ctx.email) === ws.domain,
  );
  // Client access off: nobody outside the workspace and its domain gets in, whatever the page says.
  if (ws && !ws.clientAccess && !ctx.wsRole && !sameDomain) return role;
  const share = ctx.shareRoles.get(site.id);
  const invited = share ? maxRole(role, share) : role;

  return maxRole(invited, audienceGrant(ctx, site, { sameDomain }));
}
function otherPersonalFolder(ctx: AccessCtx, site: PagePolicy): boolean {
  return site.folderId !== null && ctx.otherPersonal.has(site.folderId);
}
function adminForSite(ctx: AccessCtx, site: PagePolicy): boolean {
  return isWorkspaceAdmin(ctx.wsRole) && ctx.workspace?.id === site.workspaceId;
}
/** The caller's role on one page, from a loaded context. */

export function roleFor(ctx: AccessCtx, site: PagePolicy): PageRole {
  if (site.status !== "active") return "none";
  if (ctx.platformAdmin || ctx.userId === site.ownerId) return "manage";
  const personal = otherPersonalFolder(ctx, site);
  const admin = adminForSite(ctx, site);
  if (!personal && admin) return "manage";
  // Keep explicit page invitations and audience permissions independent of the drive.
  let role: PageRole = admin ? "view" : "none";
  if (ctx.wsRole) role = maxRole(role, folderRole(ctx, site.folderId));
  if (site.archivedAt) return atLeast(role, "edit") ? role : "none";

  return sharedAccess(ctx, site, role);
}
