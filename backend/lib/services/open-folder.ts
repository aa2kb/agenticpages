import { folderRole } from "./folder-role";
import type { AccessCtx } from "./page-roles";
import { isWorkspaceAdmin } from "./workspace-admin";

/** The folder's ID when the caller can open that folder, else null. A page alone never discloses where it is kept. */
export function openFolderId(ctx: AccessCtx, folderId: string | null): string | null {
  if (folderId === null || !ctx.wsRole || !ctx.folderParents.has(folderId)) return null;
  const opens = isWorkspaceAdmin(ctx.wsRole) || folderRole(ctx, folderId) !== "none";
  return opens ? folderId : null;
}
