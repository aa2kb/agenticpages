import { defineOp, idParam, jsonBody, jsonResponse, z } from "../helpers/openapi";
import { OkSchema, PageMetaSchema, PageQuery } from "../helpers/schemas";
import { ShareSchema, ViewerSchema, siteParam } from "./share-links";

export const removeShare = defineOp({
  method: "delete",
  path: "/api/sites/{id}/shares/{shareId}",
  operationId: "removeShare",
  summary: "Stop sharing a site with an email",
  description:
    "Signs every current viewer out of the site, so the removed email loses access at once.",
  tags: ["Shares"],
  access: "user",
  cli: "shares remove",
  cliExample: "agenticpages shares remove st_a1b2c3d4e5f6g7h8 sh_a1b2c3d4e5f6g7h8",
  request: { params: siteParam.extend({ shareId: idParam("shareId", "sh_abc123") }) },
  responses: { 200: jsonResponse(OkSchema) },
});
const updateShareBody = z.object({ role: z.enum(["view", "comment"]) });
const updateShareResponse200 = z.object({ share: ShareSchema });

export const updateShare = defineOp({
  method: "patch",
  path: "/api/sites/{id}/shares/{shareId}",
  operationId: "updateShare",
  summary: "Change an invited person's role",
  tags: ["Shares"],
  access: "user",
  cli: "shares role",
  cliExample: "agenticpages shares role st_a1b2c3d4e5f6g7h8 sh_a1b2c3d4e5f6g7h8 view",
  request: {
    params: siteParam.extend({ shareId: idParam("shareId", "sh_abc123") }),
    body: jsonBody(updateShareBody),
  },
  responses: { 200: jsonResponse(updateShareResponse200) },
});
const listViewersResponse200 = z.object({ viewers: z.array(ViewerSchema), page: PageMetaSchema });

export const listViewers = defineOp({
  method: "get",
  path: "/api/viewers",
  operationId: "listViewers",
  summary: "List people who opened your sites",
  description:
    "One row per email, with the site they opened last. Admins see viewers of every site; everyone else sees viewers of their own sites.",
  tags: ["Viewers"],
  access: "user",
  cli: "viewers list",
  cliExample: "agenticpages viewers list --page 1 --limit 20",
  request: {
    query: PageQuery.extend({
      workspace: z.string().max(64).optional().openapi({
        description: "Only sites in this workspace (an id or `current`). Default: every workspace.",
      }),
    }),
  },
  responses: {
    200: jsonResponse(listViewersResponse200),
  },
});
