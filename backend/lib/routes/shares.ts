import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, asc, eq, sql } from "drizzle-orm";
import type { Context } from "hono";

import { siteShares, sites, workspaceMembers, workspaces } from "../../db/schema";
import type { Site } from "../../db/schema";
import { rows as selectRows } from "../helpers/db";
import { HttpError, conflict, forbidden, notFound } from "../helpers/errors";
import { newId } from "../helpers/ids";
import { defineOp, idParam, jsonBody, jsonResponse, z } from "../helpers/openapi";
import {
  OkSchema,
  OptionalPageQuery,
  PageMetaSchema,
  PageQuery,
  pageMeta,
  pageOf,
} from "../helpers/schemas";
import { sendPageLink } from "../services/page-invites";
import { emailDomain } from "../services/permissions";
import { requireSiteAccess } from "../services/sites";
import { viewerUrl } from "../services/siteviews";
import { visibleMember, logActivity } from "../services/workspaces";
import type { AppEnv } from "../types";

const ShareSchema = z
  .object({
    id: z.string().openapi({ example: "sh_a1b2c3d4e5f6g7h8" }),
    siteId: z.string(),
    email: z.string().email().openapi({ example: "friend@example.com" }),
    role: z
      .enum(["view", "comment"])
      .openapi({ description: "view: can open the page. comment: can also comment." }),
    invitedBy: z.string().nullable(),
    createdAt: z.string().datetime(),
  })
  .openapi("Share");

const ViewerSchema = z
  .object({
    email: z.string().email(),
    siteCount: z
      .number()
      .int()
      .openapi({ description: "How many of your sites this email has opened." }),
    lastSite: z.object({ id: z.string(), name: z.string(), host: z.string() }),
    lastVerifiedAt: z.string().datetime(),
  })
  .openapi("Viewer");

const siteParam = z.object({ id: idParam("id") });
const toShare = (r: typeof siteShares.$inferSelect) => ({
  id: r.id,
  siteId: r.siteId,
  email: r.email,
  role: r.role,
  invitedBy: r.invitedBy,
  createdAt: r.createdAt.toISOString(),
});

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
  responses: {
    200: jsonResponse(z.object({ shares: z.array(ShareSchema), page: PageMetaSchema })),
  },
});

const delivery = z.enum(["sent", "failed", "skipped"]);
const sendShares = defineOp({
  method: "post",
  path: "/api/sites/{id}/shares/send",
  operationId: "sendShares",
  summary: "Send or resend personal page invitations",
  description:
    "Managers only. One result per distinct email. Existing access roles are preserved. A failed email can be retried without adding a second share.",
  tags: ["Shares"],
  access: "user",
  cli: "shares send",
  cliExample: "agenticpages shares send my-page anna@example.com lee@example.com",
  request: {
    params: siteParam,
    body: jsonBody(
      z.object({
        emails: z.array(z.string().trim().toLowerCase().email().max(254)).min(1).max(50),
        role: z.enum(["view", "comment"]).default("comment"),
      }),
    ),
  },
  responses: {
    200: jsonResponse(
      z.object({
        results: z.array(
          z.object({
            email: z.string(),
            status: delivery,
            share: ShareSchema.nullable(),
            reason: z.string().nullable(),
          }),
        ),
      }),
    ),
  },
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
    body: jsonBody(
      z.object({
        email: z.string().trim().toLowerCase().email().max(254),
        role: z.enum(["view", "comment"]).default("comment"),
        notify: z.boolean().default(true),
      }),
    ),
  },
  responses: { 201: jsonResponse(z.object({ share: ShareSchema, delivery }), "Created") },
});

const removeShare = defineOp({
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

const updateShare = defineOp({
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
    body: jsonBody(z.object({ role: z.enum(["view", "comment"]) })),
  },
  responses: { 200: jsonResponse(z.object({ share: ShareSchema })) },
});

const listViewers = defineOp({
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
  request: { query: PageQuery },
  responses: {
    200: jsonResponse(z.object({ viewers: z.array(ViewerSchema), page: PageMetaSchema })),
  },
});

async function invite(
  c: Context<AppEnv>,
  site: Site,
  email: string,
  role: "view" | "comment",
  notify: boolean,
  resend: boolean,
) {
  const db = c.get("db");
  const user = c.get("user");
  let tracking: "off" | "basic" | "detailed" = "off";
  if (site.workspaceId) {
    const [ws] = await db
      .select()
      .from(workspaces)
      .where(eq(workspaces.id, site.workspaceId))
      .limit(1);
    if (!ws) throw forbidden();
    if (ws.analyticsEnabled && site.analyticsEnabled) {
      tracking = ws.detailedAnalytics ? "detailed" : "basic";
    }
    if (!ws.clientAccess) {
      const [member] = await db
        .select({ id: workspaceMembers.id })
        .from(workspaceMembers)
        .where(
          and(
            visibleMember,
            eq(workspaceMembers.workspaceId, ws.id),
            eq(workspaceMembers.email, email),
            eq(workspaceMembers.status, "active"),
          ),
        )
        .limit(1);
      const sameDomain = ws.domainVerifiedAt && ws.domain === emailDomain(email);
      if (!member && !sameDomain) {
        throw forbidden(
          `Client access is off in this workspace: only members${ws.domainVerifiedAt ? ` and @${ws.domain} addresses` : ""} can be invited`,
        );
      }
    }
  }
  // Serialize invitations for the same site so concurrent managers respect the cap.
  const id = newId("sh");
  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT id FROM sites WHERE id=${site.id} FOR UPDATE`);
    await tx.execute(sql`insert into site_shares (id,site_id,email,role,invited_by,created_at)
      select ${id},${site.id},${email},${role},${user.email},${Date.now()}
      where (select count(*) from site_shares where site_id=${site.id}) < ${MAX_SHARES_PER_SITE}
      on conflict(site_id,email) do nothing`);
  });
  const [row] = await db
    .select()
    .from(siteShares)
    .where(and(eq(siteShares.siteId, site.id), eq(siteShares.email, email)));
  if (!row) {
    throw conflict(
      `A site can be shared with up to ${MAX_SHARES_PER_SITE} emails`,
      "too_many_shares",
    );
  }
  if (row.id !== id && !resend) throw conflict(`${email} already has access`, "already_shared");
  if (row.id === id) {
    await logActivity(
      db,
      site.workspaceId,
      user.email,
      `invited ${email} to a page (${role})`,
      "page",
      site.id,
      site.name,
    );
  }
  const status: z.infer<typeof delivery> = notify
    ? (await sendPageLink(c, site, row, tracking))
      ? "sent"
      : "failed"
    : "skipped";
  return {
    email,
    status,
    share: toShare(row),
    reason: status === "failed" ? "Access saved. Email could not be sent. Try again later." : null,
  };
}

export function registerShares(api: OpenAPIHono<AppEnv>) {
  api.openapi(listShares, async (c) => {
    const site = await requireSiteAccess(c, c.req.valid("param").id, "manage");
    const rows = await c
      .get("db")
      .select()
      .from(siteShares)
      .where(eq(siteShares.siteId, site.id))
      .orderBy(asc(siteShares.createdAt));
    const { items, page } = pageOf(rows, c.req.valid("query"));
    return c.json({ shares: items.map(toShare), page }, 200);
  });

  api.openapi(addShare, async (c) => {
    const site = await requireSiteAccess(c, c.req.valid("param").id, "manage");
    const { email, role, notify } = c.req.valid("json");
    const result = await invite(c, site, email, role, notify, false);
    return c.json({ share: result.share, delivery: result.status }, 201);
  });

  api.openapi(sendShares, async (c) => {
    const site = await requireSiteAccess(c, c.req.valid("param").id, "manage");
    const { emails, role } = c.req.valid("json");
    const unique = Array.from(new Set(emails));
    const results = [];
    for (let i = 0; i < unique.length; i += 4) {
      results.push(
        ...(await Promise.all(
          unique.slice(i, i + 4).map(async (email) => {
            try {
              return await invite(c, site, email, role, true, true);
            } catch (error) {
              if (error instanceof HttpError && (error.status === 403 || error.status === 409)) {
                return { email, status: "skipped" as const, share: null, reason: error.message };
              }
              return {
                email,
                status: "failed" as const,
                share: null,
                reason: "Could not confirm access. Check the visitor list before retrying.",
              };
            }
          }),
        )),
      );
    }
    return c.json({ results }, 200);
  });

  api.openapi(updateShare, async (c) => {
    const { id, shareId } = c.req.valid("param");
    const site = await requireSiteAccess(c, id, "manage");
    const db = c.get("db");
    const [row] = await db
      .update(siteShares)
      .set({ role: c.req.valid("json").role })
      .where(and(eq(siteShares.id, shareId), eq(siteShares.siteId, site.id)))
      .returning();
    if (!row) throw notFound("No such share");
    return c.json({ share: toShare(row) }, 200);
  });

  api.openapi(removeShare, async (c) => {
    const { id, shareId } = c.req.valid("param");
    const site = await requireSiteAccess(c, id, "manage");
    const db = c.get("db");
    const removed = await db
      .delete(siteShares)
      .where(and(eq(siteShares.id, shareId), eq(siteShares.siteId, site.id)))
      .returning({ id: siteShares.id });
    if (removed.length === 0) throw notFound("No such share");
    await db
      .update(sites)
      .set({ viewerEpoch: sql`${sites.viewerEpoch} + 1` })
      .where(eq(sites.id, site.id));
    return c.json({ ok: true as const }, 200);
  });

  api.openapi(listViewers, async (c) => {
    const { page, limit } = c.req.valid("query");
    const user = c.get("user");
    const mine = user.isAdmin ? sql`` : sql` and s.owner_id = ${user.id}`;
    const db = c.get("db");
    const [total] = await selectRows<{ n: number }>(
      db,
      sql`select count(distinct v.email) as n from viewer_activity v join sites s on s.id = v.site_id where s.status = 'active'${mine}`,
    );
    const rows = await selectRows<{
      email: string;
      siteCount: number;
      siteId: string;
      siteName: string;
      subdomain: string;
      workspace: string | null;
      lastVerifiedAt: number;
    }>(
      db,
      sql`WITH recent AS (
        SELECT v.email, s.id AS "siteId", s.name AS "siteName", s.subdomain, w.workspace_subdomain AS workspace,
          v.verified_at AS "lastVerifiedAt", count(*) OVER (PARTITION BY v.email) AS "siteCount",
          row_number() OVER (PARTITION BY v.email ORDER BY v.verified_at DESC, s.id) AS position
        FROM viewer_activity v JOIN sites s ON s.id=v.site_id LEFT JOIN workspaces w ON w.id=s.workspace_id
        WHERE s.status='active'${mine}
      ) SELECT * FROM recent WHERE position=1 ORDER BY "lastVerifiedAt" DESC, email LIMIT ${limit} OFFSET ${(page - 1) * limit}`,
    );
    const viewers = rows.map((r) => ({
      email: r.email,
      siteCount: Number(r.siteCount),
      lastSite: {
        id: r.siteId,
        name: r.siteName,
        host: new URL(viewerUrl(c.env, r, r.workspace)).hostname,
      },
      lastVerifiedAt: new Date(Number(r.lastVerifiedAt)).toISOString(),
    }));
    return c.json({ viewers, page: pageMeta(Number(total?.n ?? 0), page, limit) }, 200);
  });
}
