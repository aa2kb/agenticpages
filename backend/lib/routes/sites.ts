import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, count, desc, eq, sql } from "drizzle-orm";
import type { Context } from "hono";

import { domains, files, folders, sites, versions, workspaces } from "../../db/schema";
import type { Site } from "../../db/schema";
import { rows as selectRows } from "../helpers/db";
import type { Db } from "../helpers/db";
import { badRequest, conflict, forbidden, notFound } from "../helpers/errors";
import { randomId, newId } from "../helpers/ids";
import { ErrorBody, defineOp, idParam, jsonBody, jsonResponse, z } from "../helpers/openapi";
import {
  RESERVED_LABELS,
  isReservedLabel,
  reservedExtra,
  siteNameProblem,
} from "../helpers/reserved";
import { OkSchema, PageMetaSchema, PageQuery, pageMeta } from "../helpers/schemas";
import { hasVerifiedCertificate } from "../services/domains";
import { atLeast, folderRole, loadAccess } from "../services/permissions";
import { requirePage, requireSiteAccess } from "../services/sites";
import {
  AccessLevelSchema,
  PageKindSchema,
  SiteSchema,
  siteView,
  viewerUrl,
} from "../services/siteviews";
import { updateAddress, workspaceAddress } from "../services/subdomains";
import { logActivity, resolveWorkspace } from "../services/workspaces";
import type { AppEnv } from "../types";

const AccessLevel = AccessLevelSchema;
const siteId = z.object({ id: idParam("id") });

const slugify = (text: string) =>
  text
    .normalize("NFKD")
    .replaceAll(/[\u0300-\u036F]/g, "")
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-+|-+$/g, "")
    .slice(0, 63)
    .replace(/-+$/, "");

const isUniqueError = (e: unknown) =>
  /UNIQUE constraint/i.test(`${e}${(e as { cause?: unknown })?.cause ?? ""}`);

async function currentVersion(db: Db, site: Site) {
  if (site.activeVersion === null) return null;
  const [v] = await db
    .select()
    .from(versions)
    .where(and(eq(versions.siteId, site.id), eq(versions.version, site.activeVersion)))
    .limit(1);
  return v ?? null;
}

const createSite = defineOp({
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
    body: jsonBody(
      z.object({
        name: z.string().trim().min(1).max(80).optional().openapi({ example: "My portfolio" }),
        subdomain: z.string().trim().toLowerCase().max(63).optional().openapi({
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
      }),
    ),
  },
  responses: {
    201: jsonResponse(z.object({ site: SiteSchema }), "Created"),
    409: jsonResponse(
      z.object({ error: z.object({ code: z.string(), message: z.string() }) }),
      "Name taken",
    ),
  },
});

const listSites = defineOp({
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
  responses: { 200: jsonResponse(z.object({ sites: z.array(SiteSchema), page: PageMetaSchema })) },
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
    createdAt: z.string().datetime(),
  })
  .openapi("SiteLink");

const listLinks = defineOp({
  method: "get",
  path: "/api/sites/links",
  operationId: "listSiteLinks",
  summary: "List site links with owners and viewer counts",
  description: "Admins see every site. Everyone else sees their own.",
  tags: ["Sites"],
  access: "user",
  cli: "sites links",
  request: { query: PageQuery },
  responses: { 200: jsonResponse(z.object({ links: z.array(Link), page: PageMetaSchema })) },
});

const reserved = defineOp({
  method: "get",
  path: "/api/sites/reserved-subdomains",
  operationId: "listReservedSubdomains",
  summary: "Reserved workspace and site names",
  tags: ["Sites"],
  access: "public",
  cli: "domains reserved",
  responses: { 200: jsonResponse(z.object({ reserved: z.array(z.string()), rules: z.string() })) },
});

const getSite = defineOp({
  method: "get",
  path: "/api/sites/{id}",
  operationId: "getSite",
  summary: "Get a site",
  tags: ["Sites"],
  access: "user",
  cli: "sites get",
  cliExample: "agenticpages sites get st_a1b2c3d4e5f6g7h8",
  request: { params: siteId },
  responses: { 200: jsonResponse(z.object({ site: SiteSchema })) },
});

const updateSite = defineOp({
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
    body: jsonBody(
      z.object({
        name: z.string().trim().min(1).max(80).optional(),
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
          .max(63)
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
      }),
    ),
  },
  responses: {
    200: jsonResponse(z.object({ site: SiteSchema })),
    409: jsonResponse(ErrorBody, "Name taken"),
  },
});

const deleteSite = defineOp({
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

const setAccess = defineOp({
  method: "patch",
  path: "/api/sites/{id}/access",
  operationId: "setSiteAccess",
  summary: "Set who can view the site",
  description: "Changing the level signs every current viewer out of the site.",
  tags: ["Sites"],
  access: "user",
  cli: "sites access",
  cliExample: "agenticpages sites access st_a1b2c3d4e5f6g7h8 gated",
  request: {
    params: siteId,
    body: jsonBody(
      z.object({
        accessLevel: AccessLevel.optional(),
        commentsEnabled: z.boolean().optional(),
        audienceRole: z
          .enum(["view", "comment"])
          .optional()
          .openapi({ description: "What the audience may do. Default: unchanged." }),
        commentVisibility: z.enum(["all", "own"]).nullable().optional().openapi({
          description:
            "Override the workspace's comment visibility for this page (`null`: follow the workspace).",
        }),
      }),
    ),
  },
  responses: { 200: jsonResponse(z.object({ site: SiteSchema })) },
});

const archiveSite = defineOp({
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
  responses: { 200: jsonResponse(z.object({ site: SiteSchema })) },
});
const restoreSite = defineOp({
  method: "post",
  path: "/api/sites/{id}/restore",
  operationId: "restoreSite",
  summary: "Restore an archived page",
  description: "It goes back to the folder it was in, with the same link.",
  tags: ["Sites"],
  access: "user",
  cli: "sites restore",
  request: { params: siteId },
  responses: { 200: jsonResponse(z.object({ site: SiteSchema })) },
});

/** A manager cannot file another person's page in a personal folder. */
async function folderForWrite(
  c: Context<AppEnv>,
  workspaceId: string,
  folderId: string | null | undefined,
  wsAdmin: boolean,
  siteOwner: string,
) {
  const db = c.get("db");
  const user = c.get("user");
  const target = folderId
    ? eq(folders.id, folderId)
    : and(eq(folders.ownerId, user.id), sql`${folders.personal} = 1 AND ${folders.kind} = 'drive'`);
  const [f] = await db
    .select()
    .from(folders)
    .where(and(eq(folders.workspaceId, workspaceId), target))
    .limit(1);
  if (!f || (f.personal && f.ownerId !== user.id)) {
    throw notFound("No such folder in this workspace");
  }
  if (f.personal && siteOwner !== user.id) {
    throw forbidden("Only your own pages can go in your Personal Drive");
  }
  if (wsAdmin || f.ownerId === user.id) return f.id;
  const [ws] = await db.select().from(workspaces).where(eq(workspaces.id, workspaceId)).limit(1);
  const ctx = await loadAccess(db, ws ?? null, { userId: user.id, email: user.email });
  if (!atLeast(folderRole(ctx, f.id), "edit")) throw forbidden("You can only view this folder");
  return f.id;
}

const cover = defineOp({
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

export function registerSites(api: OpenAPIHono<AppEnv>) {
  api.openapi(cover, async (c) => {
    const site = await requireSiteAccess(c, c.req.valid("param").id, "edit");
    const object = await c.env.SITES.get(`covers/${site.id}.png`);
    if (!object) throw notFound("No cover");
    return c.body(object.body, 200, {
      "Content-Type": "image/png",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    });
  });
  api.openapi(createSite, async (c) => {
    const body = c.req.valid("json");
    const db = c.get("db");
    const user = c.get("user");
    const extra = reservedExtra(c.env);
    let label = body.subdomain ?? (body.name ? slugify(body.name) : `site-${randomId(8)}`);
    // Preserve display titles even when the derived ID is reserved. Explicit IDs must match exactly.
    if (body.subdomain === undefined && isReservedLabel(label, extra)) {
      label = `page-${label.slice(0, 58).replace(/-+$/, "")}`;
    }
    const problem = siteNameProblem(label, extra);
    if (problem) {
      throw badRequest(
        body.subdomain ? problem : `${problem}. Pass a "subdomain" for the address`,
        "invalid_subdomain",
      );
    }
    const taken = new HttpError409(label);
    const hostname = `${label}.${c.env.BASE_DOMAIN}`;
    const ws = await resolveWorkspace(c, body.workspaceId ?? "current");
    const folderId = await folderForWrite(c, ws.workspace.id, body.folderId, ws.admin, user.id);
    const id = newId("st");
    // Reserve the legacy host atomically against workspace renames and platform aliases.
    const now = Date.now();
    try {
      const inserted = await db.execute(sql`insert into sites
        (id, owner_id, name, description, subdomain, site_subdomain, active_version, analytics_enabled,
          workspace_id, folder_id, kind, source, access_level, created_at, updated_at)
        select ${id}, ${user.id}, ${body.name ?? label}, ${body.description ?? null}, ${label}, ${label}, 0,
          ${Number(body.analyticsEnabled ?? true)}, ${ws.workspace.id}, ${folderId}, ${body.kind ?? "website"},
          ${body.source ?? (c.get("via") === "api_key" ? "cli" : null)}, ${body.accessLevel ?? "private"}, ${now}, ${now}
        where not exists (select 1 from domains where hostname = ${hostname})
          and not exists (select 1 from workspaces where workspace_subdomain = ${label})`);
      if (!inserted.rowCount) throw taken.err();
    } catch (error) {
      if (isUniqueError(error)) throw taken.err();
      throw error;
    }
    const [site] = await db.select().from(sites).where(eq(sites.id, id));
    if (!site) throw notFound();
    const [v0] = await db
      .insert(versions)
      .values({ id: newId("vr"), siteId: id, version: 0, createdBy: user.id })
      .returning();
    await logActivity(db, ws.workspace.id, user.email, "created a page", "page", id, site.name);
    return c.json(
      {
        site: {
          ...siteView(c.env, site, v0, ws.workspace.workspaceSubdomain),
          ...workspaceAddress(c.env, site, ws.workspace),
        },
      },
      201,
    );
  });

  api.openapi(listSites, async (c) => {
    const { page, limit, all, workspace } = c.req.valid("query");
    const user = c.get("user");
    if (all === "true" && !user.isAdmin) throw forbidden("Only admins can list every site");
    const db = c.get("db");
    const wsId =
      all === "true" ? null : (await resolveWorkspace(c, workspace ?? "current")).workspace.id;
    const where = and(
      eq(sites.status, "active"),
      all === "true" ? undefined : and(eq(sites.ownerId, user.id), eq(sites.workspaceId, wsId!)),
    );
    const [{ n } = { n: 0 }] = await db.select({ n: count() }).from(sites).where(where);
    const rows = await db
      .select({ site: sites, label: workspaces.workspaceSubdomain })
      .from(sites)
      .leftJoin(workspaces, eq(workspaces.id, sites.workspaceId))
      .where(where)
      .orderBy(desc(sites.createdAt))
      .limit(limit)
      .offset((page - 1) * limit);
    return c.json(
      {
        sites: rows.map(({ site, label }) => siteView(c.env, site, undefined, label)),
        page: pageMeta(n, page, limit),
      },
      200,
    );
  });

  api.openapi(listLinks, async (c) => {
    const { page, limit } = c.req.valid("query");
    const user = c.get("user");
    const db = c.get("db");
    const mine = user.isAdmin ? sql`` : sql` and s.owner_id = ${user.id}`;
    const [total] = await selectRows<{ n: number }>(
      db,
      sql`select count(*) as n from sites s where s.status = 'active'${mine}`,
    );
    const rows = await selectRows<{
      id: string;
      name: string;
      subdomain: string;
      accessLevel: Site["accessLevel"];
      activeVersion: number | null;
      createdAt: number;
      workspace: string | null;
      ownerId: string;
      ownerEmail: string;
      ownerFirstName: string | null;
      ownerLastName: string | null;
      viewerCount: number;
    }>(
      db,
      sql`select s.id, s.name, s.subdomain, w.workspace_subdomain as workspace, s.access_level as "accessLevel", s.active_version as "activeVersion", s.created_at as "createdAt",
        u.id as "ownerId", u.email as "ownerEmail", u.first_name as "ownerFirstName", u.last_name as "ownerLastName",
        (select count(distinct email) from viewer_activity where site_id = s.id) as "viewerCount"
      from sites s join users u on u.id = s.owner_id left join workspaces w on w.id = s.workspace_id
      where s.status = 'active'${mine}
      order by s.created_at desc limit ${limit} offset ${(page - 1) * limit}`,
    );
    const links = rows.map(({ workspace, ...r }) => {
      const url = viewerUrl(c.env, r, workspace);
      return {
        ...r,
        host: new URL(url).hostname,
        url,
        createdAt: new Date(Number(r.createdAt)).toISOString(),
        viewerCount: Number(r.viewerCount),
      };
    });
    return c.json({ links, page: pageMeta(Number(total?.n ?? 0), page, limit) }, 200);
  });

  api.openapi(reserved, (c) =>
    c.json(
      {
        reserved: [...new Set([...RESERVED_LABELS, ...reservedExtra(c.env)])].sort(),
        rules:
          "3 to 63 lowercase letters, numbers or hyphens; not starting or ending with a hyphen; no two hyphens in a row. Names starting with clkmail, clk-, clk. or xn-- are reserved too.",
      },
      200,
    ),
  );

  api.openapi(getSite, async (c, next) => {
    const id = c.req.valid("param").id;
    // Other modules own fixed paths like /api/sites/available-domains; let them answer.
    if (!id.startsWith("st_")) return (await next()) as never;
    const { site, workspace, role } = await requirePage(c, id, "view");
    // Keep this on the detail read. Match the live version only, including the
    // index.html fallback used by serveContent. Never expose a file listing.
    const [live] =
      site.activeVersion === null
        ? []
        : await c
            .get("db")
            .select({
              version: versions,
              custom: domains,
              hasHomePage: sql<number>`exists (select 1 from ${files} where ${files.versionId} = ${versions.id}
          and ${files.path} in (${versions.defaultPage}, 'index.html'))`,
            })
            .from(versions)
            .leftJoin(
              domains,
              and(
                eq(domains.siteId, versions.siteId),
                eq(domains.type, "custom"),
                eq(domains.deletedByUser, false),
                eq(domains.approvalStatus, "approved"),
                eq(domains.dnsStatus, "active"),
              ),
            )
            .where(and(eq(versions.siteId, site.id), eq(versions.version, site.activeVersion)))
            .limit(1);
    const view = siteView(c.env, site, live?.version ?? null, workspace?.workspaceSubdomain);
    const custom = live?.custom;
    const nested = workspaceAddress(c.env, site, workspace);
    const address =
      c.env.WORKSPACE_VIEWER === "1"
        ? nested.workspaceSiteUrl
        : custom && hasVerifiedCertificate(custom)
          ? `https://${custom.hostname}`
          : nested.workspaceSiteReady
            ? nested.workspaceSiteUrl
            : view.url;
    const activeDomainUrl = live?.version.fileCount && !site.archivedAt ? address : null;
    return c.json(
      {
        site: {
          ...view,
          ...nested,
          role,
          activeDomainUrl,
          hasHomePage: Boolean(live?.hasHomePage),
        },
      },
      200,
    );
  });

  api.openapi(updateSite, async (c) => {
    const body = c.req.valid("json");
    if (Object.keys(body).length === 0) throw badRequest("Send at least one field to change");
    const { site, role, workspace } = await requirePage(
      c,
      c.req.valid("param").id,
      body.siteSubdomain === undefined ? "edit" : "manage",
    );
    if (body.siteSubdomain !== undefined && !workspace) {
      throw badRequest("This site needs a workspace first");
    }
    const set: Partial<Site> = { ...body, folderId: undefined };
    if (body.folderId !== undefined) {
      if (role !== "manage") throw forbidden("Only managers can move sites between drives");
      if (!site.workspaceId) throw badRequest("This page isn't in a workspace");
      const ws = await resolveWorkspace(c, site.workspaceId);
      set.folderId = await folderForWrite(
        c,
        site.workspaceId,
        body.folderId,
        ws.admin,
        site.ownerId,
      );
    }
    const row = await updateAddress(c.get("db"), c.env, site, set);
    if (body.folderId !== undefined) {
      await logActivity(
        c.get("db"),
        site.workspaceId,
        c.get("user").email,
        "moved a page",
        "page",
        site.id,
        site.name,
      );
    }
    return c.json(
      {
        site: {
          ...siteView(
            c.env,
            row,
            await currentVersion(c.get("db"), row),
            workspace?.workspaceSubdomain,
          ),
          ...workspaceAddress(c.env, row, workspace),
          role,
        },
      },
      200,
    );
  });

  api.openapi(deleteSite, async (c) => {
    const site = await requireSiteAccess(c, c.req.valid("param").id, "manage");
    await c.get("db").update(sites).set({ status: "deleted" }).where(eq(sites.id, site.id));
    await logActivity(
      c.get("db"),
      site.workspaceId,
      c.get("user").email,
      "deleted a page",
      "page",
      site.id,
      site.name,
    );
    return c.json({ ok: true as const }, 200);
  });

  api.openapi(setAccess, async (c) => {
    const { accessLevel, audienceRole, commentVisibility, commentsEnabled } = c.req.valid("json");
    if (
      [accessLevel, audienceRole, commentVisibility, commentsEnabled].every((v) => v === undefined)
    ) {
      throw badRequest("Choose an access or comment setting");
    }
    const { site, workspace: ws } = await requirePage(c, c.req.valid("param").id, "manage");
    const db = c.get("db");
    if (site.workspaceId) {
      if (ws && !ws.clientAccess && (accessLevel === "public" || accessLevel === "gated")) {
        throw forbidden(
          "Client access is off in this workspace: pages can't be public or open to any email",
        );
      }
      if (ws && accessLevel === "domain" && !(ws.domainVerifiedAt && ws.domainSharing)) {
        throw badRequest(
          "Verify the workspace's domain and turn on domain sharing first",
          "domain_sharing_off",
        );
      }
    } else if (accessLevel === "workspace" || accessLevel === "domain") {
      throw badRequest("This page isn't in a workspace");
    }
    const changed = accessLevel !== undefined && site.accessLevel !== accessLevel;
    const [row] = await db
      .update(sites)
      .set({
        accessLevel,
        commentsEnabled,
        ...(audienceRole ? { audienceRole } : {}),
        ...(commentVisibility === undefined ? {} : { commentVisibility }),
        ...(changed ? { viewerEpoch: sql`${sites.viewerEpoch} + 1` } : {}),
      })
      .where(eq(sites.id, site.id))
      .returning();
    if (changed) {
      await logActivity(
        db,
        site.workspaceId,
        c.get("user").email,
        `changed access to ${accessLevel}`,
        "page",
        site.id,
        site.name,
      );
    }
    return c.json(
      {
        site: siteView(
          c.env,
          row!,
          await currentVersion(c.get("db"), row!),
          ws?.workspaceSubdomain,
        ),
      },
      200,
    );
  });

  api.openapi(archiveSite, async (c) => {
    const { site, workspace } = await requirePage(c, c.req.valid("param").id, "edit");
    const [row] = await c
      .get("db")
      .update(sites)
      .set({
        archivedAt: site.archivedAt ?? new Date(),
        viewerEpoch: sql`${sites.viewerEpoch} + 1`,
      })
      .where(eq(sites.id, site.id))
      .returning();
    await logActivity(
      c.get("db"),
      site.workspaceId,
      c.get("user").email,
      "archived a page",
      "page",
      site.id,
      site.name,
    );
    return c.json({ site: siteView(c.env, row!, undefined, workspace?.workspaceSubdomain) }, 200);
  });

  api.openapi(restoreSite, async (c) => {
    const { site, workspace } = await requirePage(c, c.req.valid("param").id, "edit");
    const [row] = await c
      .get("db")
      .update(sites)
      .set({ archivedAt: null })
      .where(eq(sites.id, site.id))
      .returning();
    await logActivity(
      c.get("db"),
      site.workspaceId,
      c.get("user").email,
      "restored a page",
      "page",
      site.id,
      site.name,
    );
    return c.json({ site: siteView(c.env, row!, undefined, workspace?.workspaceSubdomain) }, 200);
  });
}

/** 409 for an address that is taken. */
class HttpError409 {
  constructor(private readonly label: string) {}
  err() {
    return conflict(`The name "${this.label}" is already taken`, "name_taken");
  }
}
