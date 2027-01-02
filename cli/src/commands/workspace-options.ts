import type { ArgSpec, FlagSpec } from "../types";

export const enc = encodeURIComponent;
export const wsFlag: FlagSpec = {
  name: "workspace",
  type: "string",
  value: "<id>",
  description: "Workspace id. Default: your current workspace.",
};
/** For commands that find a page by its address anywhere, and by its name in one workspace. */
export const pageWorkspace: FlagSpec = {
  name: "workspace",
  type: "string",
  value: "<id>",
  description:
    "Find the page in this workspace, by address or name. Default: by address, in every workspace.",
};
export const wsArg: ArgSpec = {
  name: "workspace",
  required: true,
  description: "Workspace id (ws_...).",
};
export const siteArg: ArgSpec = {
  name: "site",
  required: true,
  description: "Page id (st_...) or its address, e.g. q3-review.",
};
export const folderArg: ArgSpec = {
  name: "folder",
  required: true,
  description: "Folder or drive id (fd_...).",
};
export const deviceDays: FlagSpec = {
  name: "days",
  type: "number",
  value: "<7|30|90>",
  description: "UTC days including today. Default 30. Visitor detail covers up to 30 days.",
};
export const filterSite: FlagSpec = {
  name: "site",
  type: "string",
  value: "<id>",
  description: "Only activity on this site id.",
};
export const visitorSite: FlagSpec = {
  name: "site",
  type: "string",
  value: "<id>",
  description: "Count only this site id.",
};
