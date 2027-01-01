import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, asc, eq, sql } from "drizzle-orm";

import { siteShares, sites } from "../../db/schema";
import { removeShare, updateShare } from "../contracts/share-access";
import { listShares, sendShares, addShare } from "../contracts/share-links";
import { HttpError, notFound } from "../helpers/errors";
import { pageOf } from "../helpers/schemas";
import { requireSiteAccess } from "../services/sites";
import type { AppEnv } from "../types";
import { invite } from "./invite-to-site";
import { registerListViewers } from "./list-viewers";
import { toShare } from "./share-view";

export { MAX_SHARES_PER_SITE } from "../contracts/share-links";

function registerShareList(api: OpenAPIHono<AppEnv>): void {
  api.openapi(listShares, async (c) => {
    const site = await requireSiteAccess(c, c.req.valid("param").id, "manage");
    const rows = await c
      .get("db")
      .select()
      .from(siteShares)
      .where(eq(siteShares.siteId, site.id))
      .orderBy(asc(siteShares.createdAt));
    const { items, page } = pageOf(rows, c.req.valid("query"));
    return c.json({ shares: items.map((row) => toShare(row)), page }, 200);
  });

  api.openapi(addShare, async (c) => {
    const site = await requireSiteAccess(c, c.req.valid("param").id, "manage");
    const { email, role, notify } = c.req.valid("json");
    const result = await invite(c, site, { email, role, delivery: notify ? "notify" : "silent" });
    return c.json({ share: result.share, delivery: result.status }, 201);
  });
}

function registerBatchInvites(api: OpenAPIHono<AppEnv>): void {
  api.openapi(sendShares, async (c) => {
    const site = await requireSiteAccess(c, c.req.valid("param").id, "manage");
    const { emails, role } = c.req.valid("json");
    const unique = [...new Set(emails)];
    const results = [];
    for (let i = 0; i < unique.length; i += 4) {
      results.push(
        ...(await Promise.all(
          unique.slice(i, i + 4).map(async (email) => {
            try {
              return await invite(c, site, { email, role, delivery: "resend" });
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
}

function registerShareChanges(api: OpenAPIHono<AppEnv>): void {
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
}

/** Register share invitations, role changes and viewer history. */
export function registerShares(api: OpenAPIHono<AppEnv>): void {
  registerShareList(api);
  registerBatchInvites(api);
  registerShareChanges(api);
  registerListViewers(api);
}
