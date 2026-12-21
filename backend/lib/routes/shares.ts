import { and, asc, count, eq, sql } from "drizzle-orm";
import type { OpenAPIHono } from "@hono/zod-openapi";
import { siteShares, sites, workspaceMembers, workspaces } from "../../db/schema";
import { defineOp, idParam, jsonBody, jsonResponse, z } from "../helpers/openapi";
import { conflict, forbidden, notFound } from "../helpers/errors";
import { sendEmail } from "../services/email";
import { emailDomain } from "../services/permissions";
import { viewerUrl } from "../services/siteviews";
import { logActivity } from "../services/workspaces";
import { newId } from "../helpers/ids";
import { OkSchema, OptionalPageQuery, PageMetaSchema, PageQuery, pageMeta, pageOf } from "../helpers/schemas";
import { requireSiteAccess, siteHost } from "../services/sites";
import type { AppEnv } from "../types";

const ShareSchema = z
  .object({
    id: z.string().openapi({ example: "sh_a1b2c3d4e5f6g7h8" }),
    siteId: z.string(),
    email: z.string().email().openapi({ example: "friend@example.com" }),
    role: z.enum(["view", "comment"]).openapi({ description: "view: can open the page. comment: can also comment." }),
    invitedBy: z.string().nullable(),
    createdAt: z.string().datetime(),
  })
  .openapi("Share");

const ViewerSchema = z
  .object({
    email: z.string().email(),
    siteCount: z.number().int().openapi({ description: "How many of your sites this email has opened." }),
    lastSite: z.object({ id: z.string(), name: z.string(), host: z.string() }),
    lastVerifiedAt: z.string().datetime(),
  })
  .openapi("Viewer");

const siteParam = z.object({ id: idParam("id") });
const toShare = (r: typeof siteShares.$inferSelect) => ({ id: r.id, siteId: r.siteId, email: r.email, role: r.role, invitedBy: r.invitedBy, createdAt: r.createdAt.toISOString() });

/** Emails one private site can be shared with. */
export const MAX_SHARES_PER_SITE = 1000;

const listShares = defineOp({
  method: "get",
  path: "/api/sites/{id}/shares",
  operationId: "listShares",
  summary: "List who a private site is shared with",
  tags: ["Shares"],
  access: "user",
  cli: "shares list",
  cliExample: "agenticpages shares list st_a1b2c3d4e5f6g7h8",
  request: { params: siteParam, query: OptionalPageQuery },
  responses: { 200: jsonResponse(z.object({ shares: z.array(ShareSchema), page: PageMetaSchema })) },
});

const addShare = defineOp({
  method: "post",
  path: "/api/sites/{id}/shares",
  operationId: "addShare",
  summary: "Invite someone to a page",
  description:
    "They can open the page whatever its access level, with their own role. They get an email with the link unless `notify` is false. " +
    "With the workspace's client access off, only members and addresses at its verified domain can be invited.",
  tags: ["Shares"],
  access: "user",
  cli: "shares add",
  cliExample: "agenticpages shares add st_a1b2c3d4e5f6g7h8 friend@example.com --role view",
  request: {
    params: siteParam,
    body: jsonBody(z.object({ email: z.string().trim().toLowerCase().email().max(254), role: z.enum(["view", "comment"]).default("comment"), notify: z.boolean().default(true) })),
  },
  responses: { 201: jsonResponse(z.object({ share: ShareSchema }), "Created") },
});

const removeShare = defineOp({
  method: "delete",
  path: "/api/sites/{id}/shares/{shareId}",
  operationId: "removeShare",
  summary: "Stop sharing a site with an email",
  description: "Signs every current viewer out of the site, so the removed email loses access at once.",
  tags: ["Shares"],
  access: "user",
  cli: "shares remove",
  cliExample: "agenticpages shares remove st_a1b2c3d4e5f6g7h8 sh_a1b2c3d4e5f6g7h8",
  request: { params: siteParam.extend({ shareId: idParam("shareId", "sh_abc123") }) },
  responses: { 200: jsonResponse(OkSchema) },
});

const updateShare = defineOp({
  method: "patch",
  path: "/api/sites/{id}/shares/{shareId}",
  operationId: "updateShare",
  summary: "Change an invited person's role",
  tags: ["Shares"],
  access: "user",
  cli: "shares role",
  cliExample: "agenticpages shares role st_a1b2c3d4e5f6g7h8 sh_a1b2c3d4e5f6g7h8 view",
  request: { params: siteParam.extend({ shareId: idParam("shareId", "sh_abc123") }), body: jsonBody(z.object({ role: z.enum(["view", "comment"]) })) },
  responses: { 200: jsonResponse(z.object({ share: ShareSchema })) },
});

const listViewers = defineOp({
  method: "get",
  path: "/api/viewers",
  operationId: "listViewers",
  summary: "List people who opened your sites",
  description: "One row per email, with the site they opened last. Admins see viewers of every site; everyone else sees viewers of their own sites.",
  tags: ["Viewers"],
  access: "user",
  cli: "viewers list",
  cliExample: "agenticpages viewers list --page 1 --limit 20",
  request: { query: PageQuery },
  responses: { 200: jsonResponse(z.object({ viewers: z.array(ViewerSchema), page: PageMetaSchema })) },
});

export function registerShares(api: OpenAPIHono<AppEnv>) {
  api.openapi(listShares, async (c) => {
    const site = await requireSiteAccess(c, c.req.valid("param").id, "manage");
    const rows = await c.get("db").select().from(siteShares).where(eq(siteShares.siteId, site.id)).orderBy(asc(siteShares.createdAt));
    const { items, page } = pageOf(rows, c.req.valid("query"));
    return c.json({ shares: items.map(toShare), page }, 200);
  });

  api.openapi(addShare, async (c) => {
    const site = await requireSiteAccess(c, c.req.valid("param").id, "manage");
    const { email, role, notify } = c.req.valid("json");
    const db = c.get("db");
    const user = c.get("user");
    if (site.workspaceId) {
      const [ws] = await db.select().from(workspaces).where(eq(workspaces.id, site.workspaceId)).limit(1);
      if (ws && !ws.clientAccess) {
        const [member] = await db.select({ id: workspaceMembers.id }).from(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, ws.id), eq(workspaceMembers.email, email))).limit(1);
        const sameDomain = ws.domainVerifiedAt && ws.domain === emailDomain(email);
        if (!member && !sameDomain) throw forbidden(`Client access is off in this workspace: only members${ws.domainVerifiedAt ? ` and @${ws.domain} addresses` : ""} can be invited`);
      }
    }
    const [dup] = await db.select({ id: siteShares.id }).from(siteShares).where(and(eq(siteShares.siteId, site.id), eq(siteShares.email, email))).limit(1);
    if (dup) throw conflict(`${email} already has access`, "already_shared");
    const [{ n } = { n: 0 }] = await db.select({ n: count() }).from(siteShares).where(eq(siteShares.siteId, site.id));
    if (n >= MAX_SHARES_PER_SITE) throw conflict(`A site can be shared with up to ${MAX_SHARES_PER_SITE} emails`, "too_many_shares");
    const [row] = await db.insert(siteShares).values({ id: newId("sh"), siteId: site.id, email, role, invitedBy: user.email }).returning();
    await logActivity(db, site.workspaceId, user.email, `invited ${email} to a page (${role})`, "page", site.id, site.name);
    if (notify) {
      try {
        await sendEmail(c.env, db, {
          to: email,
          subject: `${user.email} shared "${site.name}" with you`,
          text: `${user.email} shared "${site.name}" with you on AgenticPages.\n\nOpen it: ${viewerUrl(c.env, site)}\n\nYou'll confirm your email with a short code the first time.`,
        });
      } catch {
        // The invitation stands without the email.
      }
    }
    return c.json({ share: toShare(row!) }, 201);
  });

  api.openapi(updateShare, async (c) => {
    const { id, shareId } = c.req.valid("param");
    const site = await requireSiteAccess(c, id, "manage");
    const db = c.get("db");
    const [row] = await db.update(siteShares).set({ role: c.req.valid("json").role }).where(and(eq(siteShares.id, shareId), eq(siteShares.siteId, site.id))).returning();
    if (!row) throw notFound("No such share");
    return c.json({ share: toShare(row) }, 200);
  });

  api.openapi(removeShare, async (c) => {
    const { id, shareId } = c.req.valid("param");
    const site = await requireSiteAccess(c, id, "manage");
    const db = c.get("db");
    const removed = await db.delete(siteShares).where(and(eq(siteShares.id, shareId), eq(siteShares.siteId, site.id))).returning({ id: siteShares.id });
    if (removed.length === 0) throw notFound("No such share");
    await db.update(sites).set({ viewerEpoch: sql`${sites.viewerEpoch} + 1` }).where(eq(sites.id, site.id));
    return c.json({ ok: true as const }, 200);
  });

  api.openapi(listViewers, async (c) => {
    const { page, limit } = c.req.valid("query");
    const user = c.get("user");
    const mine = user.isAdmin ? sql`` : sql` and s.owner_id = ${user.id}`;
    const db = c.get("db");
    const [total] = await db.all<{ n: number }>(sql`select count(distinct v.email) as n from viewer_activity v join sites s on s.id = v.site_id where s.status = 'active'${mine}`);
    // `max(v.verified_at)` makes SQLite return the other columns of that same row (the latest visit).
    const rows = await db.all<{ email: string; siteCount: number; siteId: string; siteName: string; subdomain: string; lastVerifiedAt: number }>(
      sql`select v.email as email, count(distinct v.site_id) as siteCount, s.id as siteId, s.name as siteName, s.subdomain as subdomain, max(v.verified_at) as lastVerifiedAt
        from viewer_activity v join sites s on s.id = v.site_id
        where s.status = 'active'${mine}
        group by v.email order by lastVerifiedAt desc, v.email asc limit ${limit} offset ${(page - 1) * limit}`,
    );
    const viewers = rows.map((r) => ({
      email: r.email,
      siteCount: Number(r.siteCount),
      lastSite: { id: r.siteId, name: r.siteName, host: siteHost(c.env, r) },
      lastVerifiedAt: new Date(Number(r.lastVerifiedAt)).toISOString(),
    }));
    return c.json({ viewers, page: pageMeta(Number(total?.n ?? 0), page, limit) }, 200);
  });
}
