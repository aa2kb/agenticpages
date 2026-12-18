import { and, count, desc, eq, sql } from "drizzle-orm";
import type { OpenAPIHono } from "@hono/zod-openapi";
import { domains, sites, versions, type Site } from "../../db/schema";
import { defineOp, idParam, jsonBody, jsonResponse, z } from "../lib/openapi";
import { badRequest, conflict, forbidden } from "../lib/errors";
import { randomId, newId } from "../lib/ids";
import { RESERVED_LABELS, siteNameProblem } from "../lib/reserved";
import { OkSchema, PageMetaSchema, PageQuery, pageMeta } from "../lib/schemas";
import { requireSiteAccess, siteHost } from "../services/sites";
import { SiteSchema, siteView } from "../services/siteviews";
import type { Db } from "../lib/db";
import type { AppEnv, Bindings } from "../types";

const AccessLevel = z.enum(["public", "gated", "private"]).openapi("AccessLevel", { description: "public: anyone. gated: any email that verifies a code. private: only listed emails." });
const siteId = z.object({ id: idParam("id") });

const slugify = (text: string) =>
  text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 63).replace(/-+$/, "");

const reservedExtra = (env: Bindings) => ((env as Bindings & { RESERVED_EXTRA?: string }).RESERVED_EXTRA ?? "").split(",").map((s) => s.trim()).filter(Boolean);

const isUniqueError = (e: unknown) => /UNIQUE constraint/i.test(`${e}${(e as { cause?: unknown })?.cause ?? ""}`);

async function currentVersion(db: Db, site: Site) {
  if (site.activeVersion === null) return null;
  const [v] = await db.select().from(versions).where(and(eq(versions.siteId, site.id), eq(versions.version, site.activeVersion))).limit(1);
  return v ?? null;
}

const createSite = defineOp({
  method: "post",
  path: "/api/sites",
  operationId: "createSite",
  summary: "Create a site",
  description:
    "Creates a site at `<subdomain>.agenticpages.dev` with an empty version 0 already live. " +
    "Without `subdomain` the address comes from `name`; with neither, a random one is made.",
  tags: ["Sites"],
  access: "user",
  cli: "sites create",
  cliExample: 'agenticpages sites create my-portfolio --description "My work"',
  request: {
    body: jsonBody(
      z.object({
        name: z.string().trim().min(1).max(80).optional().openapi({ example: "My portfolio" }),
        subdomain: z.string().trim().toLowerCase().optional().openapi({ example: "my-portfolio", description: "The address label. 3 to 63 letters, numbers or hyphens." }),
        description: z.string().trim().max(500).optional(),
        analyticsEnabled: z.boolean().optional().openapi({ description: "Default true." }),
      }),
    ),
  },
  responses: { 201: jsonResponse(z.object({ site: SiteSchema }), "Created"), 409: jsonResponse(z.object({ error: z.object({ code: z.string(), message: z.string() }) }), "Name taken") },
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
  request: { query: PageQuery.extend({ all: z.enum(["true", "false"]).optional().openapi({ description: "Admins only: list every user's sites." }) }) },
  responses: { 200: jsonResponse(z.object({ sites: z.array(SiteSchema), page: PageMetaSchema })) },
});

const Link = z
  .object({
    id: z.string(), name: z.string(), subdomain: z.string(), host: z.string(), url: z.string(), accessLevel: AccessLevel, activeVersion: z.number().int().nullable(),
    ownerId: z.string(), ownerEmail: z.string(), ownerFirstName: z.string().nullable(), ownerLastName: z.string().nullable(),
    viewerCount: z.number().int(), createdAt: z.string().datetime(),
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
  summary: "Names that can't be used for a site",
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
  description: "The address (subdomain) never changes. `name` is the display name.",
  tags: ["Sites"],
  access: "user",
  cli: "sites update",
  cliExample: 'agenticpages sites update st_a1b2c3d4e5f6g7h8 --name "New name" --no-analytics',
  request: {
    params: siteId,
    body: jsonBody(
      z.object({
        name: z.string().trim().min(1).max(80).optional(),
        description: z.string().trim().max(500).nullable().optional().openapi({ description: "`null` clears it." }),
        analyticsEnabled: z.boolean().optional(),
        sandbox: z.boolean().optional().openapi({ description: "Serve pages with a sandboxed Content-Security-Policy." }),
      }),
    ),
  },
  responses: { 200: jsonResponse(z.object({ site: SiteSchema })) },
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
  request: { params: siteId, body: jsonBody(z.object({ accessLevel: AccessLevel })) },
  responses: { 200: jsonResponse(z.object({ site: SiteSchema })) },
});

export function registerSites(api: OpenAPIHono<AppEnv>) {
  api.openapi(createSite, async (c) => {
    const body = c.req.valid("json");
    const db = c.get("db");
    const user = c.get("user");
    const label = body.subdomain ?? (body.name ? slugify(body.name) : `site-${randomId(8)}`);
    const problem = siteNameProblem(label, reservedExtra(c.env));
    if (problem) {
      throw badRequest(body.subdomain ? problem : `${problem}. Pass a "subdomain" for the address`, "invalid_subdomain");
    }
    const taken = new HttpError409(label);
    const [clash] = await db.select({ id: domains.id }).from(domains).where(eq(domains.hostname, `${label}.${c.env.BASE_DOMAIN}`)).limit(1);
    if (clash) throw taken.err();
    const id = newId("st");
    let site: Site;
    try {
      [site] = await db
        .insert(sites)
        .values({ id, ownerId: user.id, name: body.name ?? label, description: body.description ?? null, subdomain: label, activeVersion: 0, analyticsEnabled: body.analyticsEnabled ?? true })
        .returning() as [Site];
    } catch (e) {
      if (isUniqueError(e)) throw taken.err();
      throw e;
    }
    const [v0] = await db.insert(versions).values({ id: newId("vr"), siteId: id, version: 0, createdBy: user.id }).returning();
    return c.json({ site: siteView(c.env, site, v0) }, 201);
  });

  api.openapi(listSites, async (c) => {
    const { page, limit, all } = c.req.valid("query");
    const user = c.get("user");
    if (all === "true" && !user.isAdmin) throw forbidden("Only admins can list every site");
    const db = c.get("db");
    const where = and(eq(sites.status, "active"), all === "true" ? undefined : eq(sites.ownerId, user.id));
    const [{ n } = { n: 0 }] = await db.select({ n: count() }).from(sites).where(where);
    const rows = await db.select().from(sites).where(where).orderBy(desc(sites.createdAt)).limit(limit).offset((page - 1) * limit);
    return c.json({ sites: rows.map((s) => siteView(c.env, s)), page: pageMeta(n, page, limit) }, 200);
  });

  api.openapi(listLinks, async (c) => {
    const { page, limit } = c.req.valid("query");
    const user = c.get("user");
    const db = c.get("db");
    const mine = user.isAdmin ? sql`` : sql` and s.owner_id = ${user.id}`;
    const [total] = await db.all<{ n: number }>(sql`select count(*) as n from sites s where s.status = 'active'${mine}`);
    const rows = await db.all<{
      id: string; name: string; subdomain: string; accessLevel: Site["accessLevel"]; activeVersion: number | null; createdAt: number;
      ownerId: string; ownerEmail: string; ownerFirstName: string | null; ownerLastName: string | null; viewerCount: number;
    }>(sql`select s.id, s.name, s.subdomain, s.access_level as accessLevel, s.active_version as activeVersion, s.created_at as createdAt,
        u.id as ownerId, u.email as ownerEmail, u.first_name as ownerFirstName, u.last_name as ownerLastName,
        (select count(distinct email) from viewer_activity where site_id = s.id) as viewerCount
      from sites s join users u on u.id = s.owner_id
      where s.status = 'active'${mine}
      order by s.created_at desc limit ${limit} offset ${(page - 1) * limit}`);
    const links = rows.map((r) => ({
      ...r,
      host: siteHost(c.env, r),
      url: `https://${siteHost(c.env, r)}`,
      createdAt: new Date(Number(r.createdAt)).toISOString(),
      viewerCount: Number(r.viewerCount),
    }));
    return c.json({ links, page: pageMeta(Number(total?.n ?? 0), page, limit) }, 200);
  });

  api.openapi(reserved, (c) =>
    c.json(
      {
        reserved: [...RESERVED_LABELS, ...reservedExtra(c.env)].sort(),
        rules: "3 to 63 lowercase letters, numbers or hyphens; not starting or ending with a hyphen; no two hyphens in a row. Names starting with clkmail, clk-, clk. or xn-- are reserved too.",
      },
      200,
    ),
  );

  api.openapi(getSite, async (c, next) => {
    const id = c.req.valid("param").id;
    // Other modules own fixed paths like /api/sites/available-domains; let them answer.
    if (!id.startsWith("st_")) return (await next()) as never;
    const site = await requireSiteAccess(c, id);
    return c.json({ site: siteView(c.env, site, await currentVersion(c.get("db"), site)) }, 200);
  });

  api.openapi(updateSite, async (c) => {
    const body = c.req.valid("json");
    if (Object.keys(body).length === 0) throw badRequest("Send at least one field to change");
    const site = await requireSiteAccess(c, c.req.valid("param").id);
    const [row] = await c.get("db").update(sites).set(body).where(eq(sites.id, site.id)).returning();
    return c.json({ site: siteView(c.env, row!, await currentVersion(c.get("db"), row!)) }, 200);
  });

  api.openapi(deleteSite, async (c) => {
    const site = await requireSiteAccess(c, c.req.valid("param").id);
    await c.get("db").update(sites).set({ status: "deleted" }).where(eq(sites.id, site.id));
    return c.json({ ok: true as const }, 200);
  });

  api.openapi(setAccess, async (c) => {
    const { accessLevel } = c.req.valid("json");
    const site = await requireSiteAccess(c, c.req.valid("param").id);
    const changed = site.accessLevel !== accessLevel;
    const [row] = await c.get("db").update(sites).set({ accessLevel, ...(changed ? { viewerEpoch: sql`${sites.viewerEpoch} + 1` } : {}) }).where(eq(sites.id, site.id)).returning();
    return c.json({ site: siteView(c.env, row!, await currentVersion(c.get("db"), row!)) }, 200);
  });
}

/** 409 for an address that is taken. */
class HttpError409 {
  constructor(private label: string) {}
  err() {
    return conflict(`The name "${this.label}" is already taken`, "name_taken");
  }
}
