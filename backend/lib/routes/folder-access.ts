import type { Folder } from "../../db/schema";
import type { PageRole } from "../services/permissions";

/** Combine owner, personal folder and workspace privileges with the explicit grant. */

export function folderAccess(
  folderRow: Folder,
  { userId, admin }: { userId: string | null; admin: boolean },
  grant: PageRole,
): PageRole {
  if (folderRow.ownerId === userId) return "manage";
  if (folderRow.personal) return admin ? "view" : "none";
  return admin ? "manage" : grant;
}
