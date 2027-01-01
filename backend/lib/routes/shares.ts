import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, asc, eq, sql } from "drizzle-orm";
import type { Context } from "hono";

import { siteShares, sites, workspaceMembers, workspaces } from "../../db/schema";
import type { Site } from "../../db/schema";
import { removeShare, updateShare, listViewers } from "../contracts/share-access";
import type { delivery } from "../contracts/share-links";
import { MAX_SHARES_PER_SITE, listShares, sendShares, addShare } from "../contracts/share-links";
import { rows as selectRows } from "../helpers/db";
import { HttpError, conflict, forbidden, notFound } from "../helpers/errors";
import { newId } from "../helpers/ids";
import type { z } from "../helpers/openapi";
import { pageMeta, pageOf } from "../helpers/schemas";
import { sendPageLink } from "../services/page-invites";
import { emailDomain } from "../services/permissions";
import { requireSiteAccess } from "../services/sites";
import { viewerUrl } from "../services/siteviews";
import { visibleMember, logActivity } from "../services/workspaces";
import type { AppEnv } from "../types";

export { MAX_SHARES_PER_SITE } from "../contracts/share-links";

const toShare = (r: typeof siteShares.$inferSelect) => ({
  id: r.id,
  siteId: r.siteId,
  email: r.email,
  role: r.role,
  invitedBy: r.invitedBy,
  createdAt: r.createdAt.toISOString(),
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

/** Register share invitations, role changes and viewer history. */
export function registerShares(api: OpenAPIHono<AppEnv>): void {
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
