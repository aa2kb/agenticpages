import { maxRole } from "./max-role";
import type { AccessCtx, PageRole } from "./page-roles";

/** The folder's role for the caller: its own, or its drive's (subfolders inherit). */
export function folderRole(ctx: AccessCtx, folderId: string | null): PageRole {
  if (!folderId || ctx.otherPersonal.has(folderId)) return "none";
  let role: PageRole = "none";
  for (
    let id: string | null | undefined = folderId, depth = 0;
    id && depth < 3;
    id = ctx.folderParents.get(id), depth++
  ) {
    const folderGrant = ctx.folderRoles.get(id);
    if (folderGrant) role = maxRole(role, folderGrant);
  }
  return role;
}
