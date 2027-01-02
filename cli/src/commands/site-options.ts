import type { ArgSpec, FlagSpec } from "../types";

export const siteArg: ArgSpec = {
  name: "site",
  required: true,
  description: "Site id (st_...) or its address, e.g. my-site.",
};
/** For every command that finds a site by name or address. */
export const siteWorkspace: FlagSpec = {
  name: "workspace",
  type: "string",
  value: "<id>",
  description: "Workspace to look up the site name in. Default: your current workspace.",
};
export const versionArg: ArgSpec = {
  name: "version",
  required: true,
  description: "Version number.",
};
export const pageFlags: FlagSpec[] = [
  { name: "page", type: "number", value: "<n>", description: "Page number. Default 1." },
  {
    name: "limit",
    type: "number",
    value: "<n>",
    description: "Rows per page, 1 to 100. Default 20.",
  },
];

/** Limits a list over all workspaces to one of them. */
export const onlyWorkspace: FlagSpec = {
  name: "workspace",
  type: "string",
  value: "<id>",
  description: "Only sites in this workspace. Use current for the current one.",
};

export const LEVELS = ["private", "workspace", "domain", "gated", "public"];
export const kindFlag: FlagSpec = {
  name: "kind",
  type: "string",
  value: "<kind>",
  description: "page, presentation, website or app.",
};
export const sourceFlag: FlagSpec = {
  name: "source",
  type: "string",
  value: "<tool>",
  description: "Where it was made, e.g. claude, chatgpt, html.",
};
export const enc = encodeURIComponent;
