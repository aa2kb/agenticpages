import { AccessLevelSchema } from "../../services/siteviews";
import { PUBLISH_MAX_FILES } from "./read-publish-files";

/** The arguments of `publish_site`. */
export const PUBLISH_SCHEMA = {
  type: "object",
  properties: {
    site: {
      type: "string",
      description:
        "Site id (st_...), address label or name. A name that does not exist yet is created (see `create`).",
    },
    workspace: {
      type: "string",
      description:
        "Id of the workspace of the site, new or existing (see list_workspaces). Default: your current workspace.",
    },
    accessLevel: {
      type: "string",
      enum: AccessLevelSchema.options,
      description:
        "Who can open a new site. Default private. A level that the workspace has turned off is refused before anything is stored. " +
        "For a site that exists it must be the level that it has; change it with set_site_access.",
    },
    files: {
      type: "array",
      minItems: 1,
      maxItems: PUBLISH_MAX_FILES,
      description: "The site's files. Paths are relative, like `index.html` or `css/site.css`.",
      items: {
        type: "object",
        properties: {
          path: { type: "string" },
          content: {
            type: "string",
            description: "The file content as text, or base64 for binary files.",
          },
          encoding: { type: "string", enum: ["utf8", "base64"], description: "Default utf8." },
        },
        required: ["path", "content"],
      },
    },
    description: {
      type: "string",
      description: "Short description, used only when the site is created.",
    },
    create: {
      type: "boolean",
      description: "Create the site when it does not exist. Default true.",
    },
    activate: { type: "boolean", description: "Make the new version live. Default true." },
    defaultPage: {
      type: "string",
      description: "The file shown at the site root. Default: index.html or the first page.",
    },
    version: {
      type: "integer",
      minimum: 0,
      description:
        "Add the files to this existing version instead of making a new one. Use it to publish a big site in several calls.",
    },
  },
  required: ["site", "files"],
};
