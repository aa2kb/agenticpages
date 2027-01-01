import type { WsRole } from "./page-roles";
/** Workspace administration is a read grant on other Personal Drives, never a folder membership. */
export const isWorkspaceAdmin = (role: WsRole | null): boolean =>
  role === "owner" || role === "admin";
