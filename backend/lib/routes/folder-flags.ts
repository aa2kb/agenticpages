import type { Folder } from "../../db/schema";
import type { PageRole } from "../services/permissions";

function canEditFolder(folderRow: Folder, role: PageRole): boolean {
  return role === "manage" || (role === "edit" && !folderRow.id.startsWith("dr_"));
}
function canJoinDrive(folderRow: Folder, role: PageRole): boolean {
  return (
    !folderRow.personal &&
    folderRow.kind === "drive" &&
    folderRow.id.startsWith("dr_") &&
    role === "none"
  );
}
/** Select the actions available on a folder or drive. */

export function folderFlags(
  folderRow: Folder,
  role: PageRole,
): { personal: boolean; can: { rename: boolean; delete: boolean; share: boolean; join: boolean } } {
  const personal = folderRow.kind === "drive" && folderRow.personal;
  const edit = canEditFolder(folderRow, role);
  return {
    personal,
    can: {
      rename: !personal && edit,
      delete: !personal && (role === "manage" || (Boolean(folderRow.parentId) && edit)),
      share: !folderRow.personal && edit,
      join: canJoinDrive(folderRow, role),
    },
  };
}
