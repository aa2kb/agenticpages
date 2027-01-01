import type { Workspace } from "../../db/schema";

export type PageRole = "none" | "view" | "comment" | "edit" | "manage";
export const ROLE_RANK: Record<PageRole, number> = {
  none: 0,
  view: 1,
  comment: 2,
  edit: 3,
  manage: 4,
};
/** Check whether a page role grants the requested access level. */
export const atLeast = (role: PageRole, min: PageRole): boolean =>
  ROLE_RANK[role] >= ROLE_RANK[min];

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
