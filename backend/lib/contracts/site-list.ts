import { defineOp, idParam, jsonBody, jsonResponse, z } from "../helpers/openapi";
import { PageMetaSchema, PageQuery } from "../helpers/schemas";
import { AccessLevelSchema, PageKindSchema, SiteSchema } from "../services/siteviews";

const LABEL_LENGTH = 63;
const NAME_LENGTH = 80;

export const AccessLevel = AccessLevelSchema;

export const siteId = z.object({ id: idParam("id") });
const createSiteBody = z.object({
  name: z.string().trim().min(1).max(NAME_LENGTH).optional().openapi({ example: "My portfolio" }),
  subdomain: z.string().trim().toLowerCase().max(LABEL_LENGTH).optional().openapi({
    example: "my-portfolio",
    description:
      "Public ID in the workspace path and source host. Use 3 to 63 letters, numbers or hyphens.",
  }),
  description: z.string().trim().max(500).optional(),
  analyticsEnabled: z.boolean().optional().openapi({ description: "Default true." }),
  workspaceId: z
    .string()
    .max(64)
    .optional()
    .openapi({ description: "Workspace id or `current` (default)." }),
  folderId: z.string().max(64).nullable().optional().openapi({
    description:
      "Defaults to your Personal Drive. You need edit access to choose another folder or drive.",
  }),
  kind: PageKindSchema.optional().openapi({ description: "Default website." }),
  source: z.string().trim().toLowerCase().max(30).optional().openapi({ example: "claude" }),
  accessLevel: AccessLevel.optional().openapi({
    description:
      "Private by default. Members of the drive can edit its sites. Workspace members can join open drives.",
  }),
});
const createSiteResponse201 = z.object({ site: SiteSchema });
const createSiteResponse409 = z.object({
  error: z.object({ code: z.string(), message: z.string() }),
});

export const createSite = defineOp({
  method: "post",
  path: "/api/sites",
  operationId: "createSite",
  summary: "Create a site",
  description:
    "Creates a site at `<workspace>.agenticpages.dev/<subdomain>` with an empty version 0 already live. " +
    "Omit `subdomain` to derive the label from `name`. Reserved names get a page- prefix. Omit both for a random address.",
  tags: ["Sites"],
  access: "user",
  cli: "sites create",
  cliExample: 'agenticpages sites create my-portfolio --description "My work"',
  request: {
    body: jsonBody(createSiteBody),
  },
  responses: {
    201: jsonResponse(createSiteResponse201, "Created"),
    409: jsonResponse(createSiteResponse409, "Name taken"),
  },
});
const listSitesResponse200 = z.object({ sites: z.array(SiteSchema), page: PageMetaSchema });

export const listSites = defineOp({
  method: "get",
  path: "/api/sites",
  operationId: "listSites",
  summary: "List your sites",
  tags: ["Sites"],
  access: "user",
  cli: "sites list",
  cliExample: "agenticpages sites list --page 1 --limit 20",
  description:
    "Sites you own in the current workspace (or `workspace`). `all=true` lists every user's sites (platform admins only). Use `listPages` for the full directory.",
  request: {
    query: PageQuery.extend({
      all: z
        .enum(["true", "false"])
        .optional()
        .openapi({ description: "Platform admins only: list every user's sites." }),
      workspace: z
        .string()
        .max(64)
        .optional()
        .openapi({ description: "Workspace id or `current` (default)." }),
    }),
  },
  responses: { 200: jsonResponse(listSitesResponse200) },
});

const Link = z
  .object({
    id: z.string(),
    name: z.string(),
    subdomain: z.string(),
    host: z.string(),
    url: z.string(),
    accessLevel: AccessLevel,
    activeVersion: z.number().int().nullable(),
    ownerId: z.string(),
    ownerEmail: z.string(),
    ownerFirstName: z.string().nullable(),
    ownerLastName: z.string().nullable(),
    viewerCount: z.number().int(),
    createdAt: z.iso.datetime(),
  })
  .openapi("SiteLink");
const listLinksResponse200 = z.object({ links: z.array(Link), page: PageMetaSchema });

export const listLinks = defineOp({
  method: "get",
  path: "/api/sites/links",
  operationId: "listSiteLinks",
  summary: "List site links with owners and viewer counts",
  description: "Admins see every site. Everyone else sees their own.",
  tags: ["Sites"],
  access: "user",
  cli: "sites links",
  request: {
    query: PageQuery.extend({
      workspace: z.string().max(64).optional().openapi({
        description: "Only sites in this workspace (an id or `current`). Default: every workspace.",
      }),
    }),
  },
  responses: { 200: jsonResponse(listLinksResponse200) },
});
