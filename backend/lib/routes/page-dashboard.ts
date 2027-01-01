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
import { atLeast, folderRole, roleFor } from "../services/permissions";
import type { AccessCtx, PageRole } from "../services/permissions";
import { resolveWorkspace } from "../services/workspaces";
import type { WsAccess } from "../services/workspaces";
import type { AppEnv } from "../types";
import { accessFor } from "./access-for";
import { pageItems } from "./page-items";

type Entry = { site: Site; role: PageRole };
const DAY_MS = 86_400_000;
async function countDashboard(
  db: Db,
  { mine, editable, user }: { mine: Entry[]; editable: string[]; user: User },
): Promise<{ myPages: number; views: number; openComments: number; starred: number }> {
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
  const [starredN] = await db.select({ n: count() }).from(stars).where(eq(stars.userId, user.id));

  return {
    myPages: mine.length,
    views: views?.n ?? 0,
    openComments: open?.n ?? 0,
    starred: starredN?.n ?? 0,
  };
}
async function continueReading(
  c: Context<AppEnv>,
  ws: WsAccess,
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
    ws,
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
function sharedPages(all: Entry[], user: User, ctx: AccessCtx): Entry[] {
  return all
    .filter(
      (row) =>
        row.site.ownerId !== user.id &&
        (ctx.shareRoles.has(row.site.id) ||
          (row.site.folderId != null &&
            row.site.folderId !== "" &&
            folderRole(ctx, row.site.folderId) !== "none")),
    )
    .toSorted((a, b) => b.site.updatedAt.getTime() - a.site.updatedAt.getTime())
    .slice(0, 4);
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
    const shared = sharedPages(all, user, ctx);
    const [stats, cont, recent, sharedItems] = await Promise.all([
      countDashboard(db, { mine, editable, user }),
      continueReading(c, ws, all),
      recentComments(db, user, editable),
      pageItems(c, ws, shared),
    ]);
    return c.json(
      {
        stats,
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
