import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, count, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Context } from "hono";

import { comments, pageViewDays, pageVisits, sites, stars } from "../../db/schema";
import type { Site, User, Comment } from "../../db/schema";
import type { PageItemSchema } from "../contracts/directory";
import { getDashboard } from "../contracts/page-list";
import type { Db } from "../helpers/db";
import type { z } from "../helpers/openapi";
import { requireRow } from "../helpers/require-row";
import { atLeast, openFolderId, roleFor } from "../services/permissions";
import type { AccessCtx, PageRole } from "../services/permissions";
import { sharedPages } from "../services/shared-pages";
import { sharedScope } from "../services/shared-scope";
import { resolveWorkspace } from "../services/workspaces";
import type { AppEnv } from "../types";
import { accessFor } from "./access-for";
import { pageItems } from "./page-items";

type Entry = { site: Site; role: PageRole };
const DAY_MS = 86_400_000;
async function countDashboard(
  db: Db,
  { mine, editable }: { mine: Entry[]; editable: string[] },
): Promise<{ myPages: number; views: number; openComments: number }> {
  const mineIds = mine.map((r) => r.site.id);
  const since = new Date(Date.now() - 30 * DAY_MS).toISOString().slice(0, 10);
  const [views] =
    mineIds.length > 0
      ? await db
          .select({ n: sql<number>`coalesce(sum(${pageViewDays.views}), 0)` })
          .from(pageViewDays)
          .where(and(inArray(pageViewDays.siteId, mineIds), sql`${pageViewDays.day} >= ${since}`))
      : [{ n: 0 }];

  const [open] =
    editable.length > 0
      ? await db
          .select({ n: count() })
          .from(comments)
          .where(
            and(
              inArray(comments.siteId, editable),
              isNull(comments.parentId),
              isNull(comments.resolvedAt),
              isNull(comments.deletedAt),
            ),
          )
      : [{ n: 0 }];
  return {
    myPages: mine.length,
    views: views?.n ?? 0,
    openComments: open?.n ?? 0,
  };
}
async function continueReading(
  c: Context<AppEnv>,
  ctx: AccessCtx,
  all: Entry[],
): Promise<(z.infer<typeof PageItemSchema> & { lastOpenedAt: string })[]> {
  const db = c.get("db");
  const user = c.get("user");
  const byId = new Map(all.map((r) => [r.site.id, r]));
  const visits = await db
    .select()
    .from(pageVisits)
    .where(eq(pageVisits.email, user.email.toLowerCase()))
    .orderBy(desc(pageVisits.lastAt))
    .limit(30);
  const recentVisits = visits.filter((v) => byId.has(v.siteId)).slice(0, 3);

  const items = await pageItems(
    c,
    ctx,
    recentVisits.map((v) => requireRow(byId.get(v.siteId))),
  );

  return items.map((page, i) => ({
    ...page,
    lastOpenedAt: requireRow(recentVisits[i]).lastAt.toISOString(),
  }));
}
async function recentComments(
  db: Db,
  user: User,
  editable: string[],
): Promise<{ c: Comment; name: string }[]> {
  const recent =
    editable.length > 0
      ? await db
          .select({ c: comments, name: sites.name })
          .from(comments)
          .innerJoin(sites, eq(sites.id, comments.siteId))
          .where(
            and(
              inArray(comments.siteId, editable),
              isNull(comments.deletedAt),
              sql`${comments.authorEmail} <> ${user.email.toLowerCase()}`,
            ),
          )
          .orderBy(desc(comments.createdAt))
          .limit(3)
      : [];

  return recent;
}
/** The latest pages of this workspace in the "Shared with me" view. */
async function latestShared(db: Db, ctx: AccessCtx, all: Entry[]): Promise<Entry[]> {
  const byId = new Map(all.map((entry) => [entry.site.id, entry]));
  const latest = await db
    .select({ id: sites.id })
    .from(sites)
    .where(
      and(
        eq(sites.workspaceId, requireRow(ctx.workspace).id),
        eq(sites.status, "active"),
        sharedPages(db, await sharedScope(db, ctx), "shared-with-me"),
      ),
    )
    .orderBy(desc(sites.updatedAt))
    .limit(4);
  return latest.flatMap(({ id }) => byId.get(id) ?? []);
}
/** How many items the Starred view of this workspace shows. */
async function countStarred(
  db: Db,
  { userId, ctx, all }: { userId: string; ctx: AccessCtx; all: Entry[] },
): Promise<number> {
  const pages = new Set(all.map(({ site }) => site.id));
  const starred = await db.select().from(stars).where(eq(stars.userId, userId));
  return starred.filter(({ itemType, itemId }) =>
    itemType === "folder" ? openFolderId(ctx, itemId) !== null : pages.has(itemId),
  ).length;
}
/** Register the page dashboard with visits, comments, counts and shared pages. */
export function registerPageDashboard(api: OpenAPIHono<AppEnv>): void {
  api.openapi(getDashboard, async (c) => {
    const ws = await resolveWorkspace(c, c.req.valid("param").ws);
    const ctx = await accessFor(c, ws);
    const db = c.get("db");
    const user = c.get("user");
    const rows = await db
      .select()
      .from(sites)
      .where(
        and(
          eq(sites.workspaceId, ws.workspace.id),
          eq(sites.status, "active"),
          isNull(sites.archivedAt),
        ),
      );
    const all = rows
      .map((s) => ({ site: s, role: roleFor(ctx, s) }))
      .filter((r) => r.role !== "none");
    const mine = all.filter((r) => r.site.ownerId === user.id);
    const editable = all.filter((r) => atLeast(r.role, "edit")).map((r) => r.site.id);
    const shared = await latestShared(db, ctx, all);
    const [stats, starred, cont, recent, sharedItems] = await Promise.all([
      countDashboard(db, { mine, editable }),
      countStarred(db, { userId: user.id, ctx, all }),
      continueReading(c, ctx, all),
      recentComments(db, user, editable),
      pageItems(c, ctx, shared),
    ]);
    return c.json(
      {
        stats: { ...stats, starred },
        continue: cont,
        recentComments: recent.map(({ c: comment, name }) => ({
          id: comment.id,
          siteId: comment.siteId,
          pageName: name,
          authorEmail: comment.authorEmail,
          authorName: comment.authorName,
          body: comment.body,
          createdAt: comment.createdAt.toISOString(),
        })),
        shared: sharedItems,
      },
      200,
    );
  });
}
