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

export { emailDomain } from "./email-domain";
export { folderRole } from "./folder-role";
export { loadAccess } from "./load-access";
export { openFolderId } from "./open-folder";
export { pageRole, policyColumns } from "./page-role";
export {
  ROLE_RANK,
  atLeast,
  type AccessCtx,
  type PageRole,
  type Who,
  type WsRole,
} from "./page-roles";
export { roleFor } from "./role-for";
export { visiblePages } from "./visible-pages";
export { isWorkspaceAdmin } from "./workspace-admin";
