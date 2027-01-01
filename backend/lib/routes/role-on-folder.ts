import type { Folder } from "../../db/schema";
import { folderRole, isWorkspaceAdmin } from "../services/permissions";
import type { AccessCtx, PageRole } from "../services/permissions";
import { folderAccess } from "./folder-access";

/** Resolve a folder grant in the current workspace. */
export function roleOnFolder(ctx: AccessCtx, folderRow: Folder): PageRole {
  return folderAccess(
    folderRow,

    { userId: ctx.userId, admin: isWorkspaceAdmin(ctx.wsRole) },
    folderRole(ctx, folderRow.id),
  );
}
