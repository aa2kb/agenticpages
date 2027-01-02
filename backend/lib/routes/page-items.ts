import { and, count, inArray, isNull, sql } from "drizzle-orm";
import type { Context } from "hono";

import { comments, folders, siteShares } from "../../db/schema";
import type { Site, Workspace } from "../../db/schema";
import type { PageItemSchema } from "../contracts/directory";
import type { Db } from "../helpers/db";
import { distinct } from "../helpers/distinct";
import type { z } from "../helpers/openapi";
import { requireRow } from "../helpers/require-row";
import { inheritedFrom } from "../services/inherited-from";
import { openFolderId } from "../services/permissions";
import type { AccessCtx, PageRole } from "../services/permissions";
import { starredItems } from "../services/starred-items";
import type { AppEnv } from "../types";
import { pageRow } from "./page-row";
import { person } from "./person";
import { usersById } from "./users-by-id";

type PageItem = Omit<z.infer<typeof PageItemSchema>, "activity">;
/** A page with the caller's role. `workspace` is set when it belongs to a workspace the caller is not in. */
export type PageEntry = { site: Site; role: PageRole; workspace?: Workspace };
async function folderNames(db: Db, rows: PageEntry[]): Promise<Map<string, string>> {
  const ids = distinct(rows.map((r) => r.site.folderId));
  if (ids.length === 0) return new Map<string, string>();
  const found = await db
    .select({ id: folders.id, name: folders.name })
    .from(folders)
    .where(inArray(folders.id, ids));
  return new Map(found.map((f) => [f.id, f.name]));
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
type Counts = Pick<PageItem, "guestCount" | "commentCount" | "openComments">;
async function pageBatch(
  c: Context<AppEnv>,
  ctx: AccessCtx,
  entries: PageEntry[],
): Promise<PageItem[]> {
  const rows = entries.map((entry) => ({
    ...entry,
    site: { ...entry.site, folderId: openFolderId(ctx, entry.site.folderId) },
  }));
  const db = c.get("db");
  const ids = rows.map((r) => r.site.id);
  if (ids.length === 0) return [];

  // Guests and comments of another workspace's page are not the caller's to count.
  const inside = rows.filter((r) => !r.workspace).map((r) => r.site.id);

  const [owners, folderName, inherited, guests, counts, starred] = await Promise.all([
    usersById(
      db,
      rows.map((row) => row.site.ownerId),
    ),
    folderNames(db, rows),
    inheritedFrom(
      db,
      ctx,
      rows.map((row) => row.site.folderId),
    ),
    shareCountsByPage(db, inside),
    countsByPage(db, inside),
    starredItems(db, c.get("user").id, { ids, type: "page" }),
  ]);
  const countsOf = (id: string): Counts => ({
    guestCount: guests.get(id) ?? 0,
    commentCount: counts.get(id)?.n ?? 0,
    openComments: counts.get(id)?.open ?? 0,
  });
  return rows.map(({ site: pageSite, role, workspace }) => ({
    ...pageRow(c, pageSite, {
      role,
      starred: starred.has(pageSite.id),
      workspace: (workspace ?? requireRow(ctx.workspace)).workspaceSubdomain,
      external: workspace ? { workspaceName: workspace.name } : null,
      inheritedFrom: inherited.get(pageSite.folderId ?? ""),
    }),
    folderName: pageSite.folderId ? (folderName.get(pageSite.folderId) ?? null) : null,
    owner: person(owners.get(pageSite.ownerId), pageSite.ownerId),
    ...countsOf(pageSite.id),
  }));
}

/** Enrich visible pages in batches that fit the database parameter limit. */

export async function pageItems(
  c: Context<AppEnv>,
  ctx: AccessCtx,
  rows: PageEntry[],
): Promise<PageItem[]> {
  // Keep each directory aggregation within PostgreSQL's parameter limit across large drives.
  if (rows.length > 90) {
    const items = [];
    for (let i = 0; i < rows.length; i += 90) {
      items.push(...(await pageBatch(c, ctx, rows.slice(i, i + 90))));
    }
    return items;
  }
  return pageBatch(c, ctx, rows);
}
