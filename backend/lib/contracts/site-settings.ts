import { ErrorBody, defineOp, jsonBody, jsonResponse, z } from "../helpers/openapi";
import { OkSchema } from "../helpers/schemas";
import { PageKindSchema, SiteSchema } from "../services/siteviews";
import { siteId } from "./site-list";

const LABEL_LENGTH = 63;
const NAME_LENGTH = 80;
const reservedResponse200 = z.object({ reserved: z.array(z.string()), rules: z.string() });

export const reserved = defineOp({
  method: "get",
  path: "/api/sites/reserved-subdomains",
  operationId: "listReservedSubdomains",
  summary: "Reserved workspace and site names",
  description: "Names that no site or workspace can take. Anyone can read them.",
  tags: ["Sites"],
  access: "public",
  cli: "domains reserved",
  responses: { 200: jsonResponse(reservedResponse200) },
});
const getSiteResponse200 = z.object({ site: SiteSchema });

export const getSite = defineOp({
  method: "get",
  path: "/api/sites/{id}",
  operationId: "getSite",
  summary: "Get a site",
  tags: ["Sites"],
  access: "user",
  cli: "sites get",
  cliExample: "agenticpages sites get st_a1b2c3d4e5f6g7h8",
  request: { params: siteId },
  responses: { 200: jsonResponse(getSiteResponse200) },
});
const updateSiteBody = z.object({
  name: z.string().trim().min(1).max(NAME_LENGTH).optional(),
  description: z
    .string()
    .trim()
    .max(500)
    .nullable()
    .optional()
    .openapi({ description: "`null` clears it." }),
  analyticsEnabled: z.boolean().optional(),
  headerEnabled: z
    .boolean()
    .optional()
    .openapi({ description: "Show the workspace header in this page viewer." }),
  siteSubdomain: z
    .string()
    .trim()
    .toLowerCase()
    .max(LABEL_LENGTH)
    .optional()
    .openapi({ description: "Address label within this workspace." }),
  sandbox: z
    .boolean()
    .optional()
    .openapi({ description: "Serve pages with a sandboxed Content-Security-Policy." }),
  kind: PageKindSchema.optional(),
  source: z.string().trim().toLowerCase().max(30).nullable().optional(),
  folderId: z.string().max(64).nullable().optional().openapi({
    description:
      "Managers can move the site into another drive. Pass null to move your own site to your Personal Drive.",
  }),
});
const updateSiteResponse200 = z.object({ site: SiteSchema });

export const updateSite = defineOp({
  method: "patch",
  path: "/api/sites/{id}",
  operationId: "updateSite",
  summary: "Update a site",
  description:
    "Managers can change siteSubdomain once every five minutes. The public ID and its workspace path stay the same. `name` is the display name.",
  tags: ["Sites"],
  access: "user",
  cli: "sites update",
  cliExample: 'agenticpages sites update st_a1b2c3d4e5f6g7h8 --name "New name" --no-analytics',
  request: {
    params: siteId,
    body: jsonBody(updateSiteBody),
  },
  responses: {
    200: jsonResponse(updateSiteResponse200),
    409: jsonResponse(ErrorBody, "Name taken"),
  },
});

export const deleteSite = defineOp({
  method: "delete",
  path: "/api/sites/{id}",
  operationId: "deleteSite",
  summary: "Delete a site",
  description: "The site stops being served. Its address stays reserved.",
  tags: ["Sites"],
  access: "user",
  cli: "sites delete",
  request: { params: siteId },
  responses: { 200: jsonResponse(OkSchema) },
});
