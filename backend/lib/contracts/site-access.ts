import { defineOp, jsonBody, jsonResponse, z } from "../helpers/openapi";
import { SiteSchema } from "../services/siteviews";
import { AccessLevel, siteId } from "./site-list";

const setAccessBody = z.object({
  accessLevel: AccessLevel.optional(),
  commentsEnabled: z
    .boolean()
    .optional()
    .openapi({ description: "Comments on or off for this page." }),
  audienceRole: z
    .enum(["view", "comment"])
    .optional()
    .openapi({ description: "What the audience may do. Default: unchanged." }),
  commentVisibility: z.enum(["all", "own"]).nullable().optional().openapi({
    description:
      "`all`: readers see every comment except internal notes. `own`: readers see their own comments and the team's. `null`: follow the workspace.",
  }),
});
const setAccessResponse200 = z.object({ site: SiteSchema });

export const setAccess = defineOp({
  method: "patch",
  path: "/api/sites/{id}/access",
  operationId: "setSiteAccess",
  summary: "Set who can view the site",
  description:
    "For people who can manage the site. Send only what should change. Changing the level signs every current viewer out of the site. " +
    "With client access off in the workspace, `public` and `gated` answer 403. `domain` needs a verified domain with domain sharing on, or answers 400 `domain_sharing_off`.",
  tags: ["Sites"],
  access: "user",
  cli: "sites access",
  cliExample: "agenticpages sites access st_a1b2c3d4e5f6g7h8 gated",
  request: {
    params: siteId,
    body: jsonBody(setAccessBody),
  },
  responses: { 200: jsonResponse(setAccessResponse200) },
});
const archiveSiteResponse200 = z.object({ site: SiteSchema });

export const archiveSite = defineOp({
  method: "post",
  path: "/api/sites/{id}/archive",
  operationId: "archiveSite",
  summary: "Archive a page",
  description:
    "Its link stops working for readers. Editors still see it under Archive and can restore it.",
  tags: ["Sites"],
  access: "user",
  cli: "sites archive",
  cliExample: "agenticpages sites archive st_a1b2c3d4e5f6g7h8",
  request: { params: siteId },
  responses: { 200: jsonResponse(archiveSiteResponse200) },
});
const restoreSiteResponse200 = z.object({ site: SiteSchema });

export const restoreSite = defineOp({
  method: "post",
  path: "/api/sites/{id}/restore",
  operationId: "restoreSite",
  summary: "Restore an archived page",
  description: "It goes back to the folder it was in, with the same link.",
  tags: ["Sites"],
  access: "user",
  cli: "sites restore",
  request: { params: siteId },
  responses: { 200: jsonResponse(restoreSiteResponse200) },
});

export const cover = defineOp({
  method: "get",
  path: "/api/sites/{id}/cover",
  operationId: "siteCover",
  tags: ["Sites"],
  access: "user",
  summary: "Read a previously stored site image",
  deprecated: true,
  description: "Only editors can read existing images. Creating a site never generates an image.",
  noCli: "Read-only compatibility for older console versions.",
  request: { params: siteId },
  responses: {
    200: { description: "Title illustration", content: { "image/png": { schema: z.string() } } },
  },
});
