import { and, count, eq, inArray, isNull, or, sql } from "drizzle-orm";
import type { Context } from "hono";

import { comments, folders, siteShares } from "../../db/schema";
import type { Site } from "../../db/schema";
import type { PageItemSchema } from "../contracts/directory";
import type { Db } from "../helpers/db";
import { distinct } from "../helpers/distinct";
import type { z } from "../helpers/openapi";
import type { PageRole } from "../services/permissions";
import { starredItems } from "../services/starred-items";
import type { WsAccess } from "../services/workspaces";
import type { AppEnv } from "../types";
import { pageRow } from "./page-row";
import { person } from "./person";
import { usersById } from "./users-by-id";

type PageItem = Omit<z.infer<typeof PageItemSchema>, "activity">;
type Entry = { site: Site; role: PageRole };
async function visibleNames(
  c: Context<AppEnv>,
  ws: WsAccess,
  rows: Entry[],
): Promise<Map<string, string>> {
  const db = c.get("db");
  const userId = c.get("user").id;
  const folderIds = distinct(rows.map((r) => r.site.folderId));
  const fl =
    folderIds.length > 0
      ? await db
          .select({ id: folders.id, name: folders.name })
          .from(folders)
          .where(
            and(
              eq(folders.workspaceId, ws.workspace.id),
              inArray(folders.id, folderIds),
              ws.admin ? undefined : or(eq(folders.personal, false), eq(folders.ownerId, userId)),
            ),
          )
      : [];

  return new Map(fl.map((f) => [f.id, f.name]));
}
async function shareCountsByPage(db: Db, ids: string[]): Promise<Map<string, number>> {
  const shareCounts = await db
    .select({ id: siteShares.siteId, n: count() })
    .from(siteShares)
    .where(inArray(siteShares.siteId, ids))
    .groupBy(siteShares.siteId);

  return new Map(shareCounts.map((r) => [r.id, r.n]));
}
async function countsByPage(
  db: Db,
  ids: string[],
): Promise<Map<string, { id: string; n: number; open: number }>> {
  const cc = await db
    .select({
      id: comments.siteId,
      n: count(),
      open: sql<number>`sum(case when ${comments.parentId} is null and ${comments.resolvedAt} is null then 1 else 0 end)`,
    })
    .from(comments)
    .where(and(inArray(comments.siteId, ids), isNull(comments.deletedAt)))
    .groupBy(comments.siteId);

  return new Map(cc.map((r) => [r.id, r]));
}
async function pageBatch(c: Context<AppEnv>, ws: WsAccess, rows: Entry[]): Promise<PageItem[]> {
  const db = c.get("db");
  const ids = rows.map((r) => r.site.id);
  if (ids.length === 0) return [];

  const [owners, folderName, guests, counts, starred] = await Promise.all([
    usersById(
      db,
      rows.map((row) => row.site.ownerId),
    ),
    visibleNames(c, ws, rows),
    shareCountsByPage(db, ids),
    countsByPage(db, ids),
    starredItems(db, c.get("user").id, { ids, type: "page" }),
  ]);
  return rows.map(({ site: pageSite, role }) => ({
    ...pageRow(c, pageSite, {
      role,
      starred: starred.has(pageSite.id),
      workspace: ws.workspace.workspaceSubdomain,
    }),
    folderId: pageSite.folderId && folderName.has(pageSite.folderId) ? pageSite.folderId : null,
    folderName: pageSite.folderId ? (folderName.get(pageSite.folderId) ?? null) : null,
    owner: person(owners.get(pageSite.ownerId), pageSite.ownerId),
    guestCount: guests.get(pageSite.id) ?? 0,
    commentCount: counts.get(pageSite.id)?.n ?? 0,
    openComments: counts.get(pageSite.id)?.open ?? 0,
  }));
}

/** Enrich visible pages in batches that fit the database parameter limit. */

export async function pageItems(
  c: Context<AppEnv>,
  ws: WsAccess,
  rows: Entry[],
): Promise<PageItem[]> {
  // Keep each directory aggregation within PostgreSQL's parameter limit across large drives.
  if (rows.length > 90) {
    const items = [];
    for (let i = 0; i < rows.length; i += 90) {
      items.push(...(await pageBatch(c, ws, rows.slice(i, i + 90))));
    }
    return items;
  }
  return pageBatch(c, ws, rows);
}
