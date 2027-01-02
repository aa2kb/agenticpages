/** The arguments with which a tool finds a site. */
export const SITE_PROPERTIES = {
  site: {
    type: "string",
    description:
      "The site: its id (st_...), its address label or its name. A label or a name is looked up in your own sites.",
  },
  workspace: {
    type: "string",
    description:
      "Id of the workspace to look up the label or name in (see list_workspaces). Default: your current workspace.",
  },
} as const;
