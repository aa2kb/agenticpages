import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, eq, isNull } from "drizzle-orm";

import { folderMembers, folders, siteShares, sites, stars, users } from "../../db/schema";
import type { Folder, Site, User } from "../../db/schema";
import { listPages } from "../contracts/page-list";
import type { Db } from "../helpers/db";
import { notFound } from "../helpers/errors";
import { directoryActivity } from "../services/directory-activity";
import { atLeast, roleFor } from "../services/permissions";
import { resolveWorkspace } from "../services/workspaces";
import type { WsAccess } from "../services/workspaces";
import type { AppEnv } from "../types";
import { accessFor } from "./access-for";
import { activitySource } from "./activity-source";
import { directorySelection } from "./directory-selection";
import type { SearchInput } from "./directory-selection";
import { folderItems } from "./folder-items";
import { pageItems } from "./page-items";
import { roleOnFolder } from "./role-on-folder";

const byName = <T extends { name: string }>(left: T, right: T): number =>
  left.name.localeCompare(right.name, undefined, { sensitivity: "base" });
const byRecent = <T extends { updatedAt: string }>(left: T, right: T): number =>
  right.updatedAt.localeCompare(left.updatedAt);

function breadcrumbs(
  open: Folder | null,
  visibleFolders: Folder[],
): { id: string; name: string; kind: "folder" | "drive" }[] {
  const breadcrumb: { id: string; name: string; kind: "folder" | "drive" }[] = [];
  for (
    let folderRow: Folder | undefined = open ?? undefined;
    folderRow;
    folderRow = folderRow.parentId
      ? visibleFolders.find((p) => p.id === folderRow.parentId)
      : undefined
  ) {
    breadcrumb.unshift({ id: folderRow.id, name: folderRow.name, kind: folderRow.kind });
  }

  return breadcrumb;
}
async function loadDirectory(
  db: Db,
  ws: WsAccess,
  user: User,
): Promise<
  Pick<SearchInput, "allFolders" | "starredIds" | "myShareCount" | "folderHasMembers"> & {
    rows: Site[];
  }
> {
  const [allFolders, rows, starredRows, shares, members] = await Promise.all([
    db.select().from(folders).where(eq(folders.workspaceId, ws.workspace.id)),
    db
      .select()
      .from(sites)
      .where(and(eq(sites.workspaceId, ws.workspace.id), eq(sites.status, "active"))),
    db.select().from(stars).where(eq(stars.userId, user.id)),
    db
      .select({ id: siteShares.siteId })
      .from(siteShares)
      .innerJoin(sites, eq(sites.id, siteShares.siteId))
      .where(and(eq(sites.workspaceId, ws.workspace.id), eq(sites.ownerId, user.id))),
    db
      .select({ id: folderMembers.folderId })
      .from(folderMembers)
      .innerJoin(users, and(eq(users.id, folderMembers.userId), isNull(users.deletedAt)))
      .innerJoin(folders, eq(folders.id, folderMembers.folderId))
      .where(eq(folders.workspaceId, ws.workspace.id)),
  ]);
  return {
    allFolders,
    rows,
    starredIds: new Set(starredRows.map((star) => `${star.itemType}:${star.itemId}`)),
    myShareCount: new Set(shares.map((row) => row.id)),
    folderHasMembers: new Set(members.map((row) => row.id)),
  };
}
/** Register the workspace directory, folder breadcrumbs and optional page activity. */
export function registerDirectory(api: OpenAPIHono<AppEnv>): void {
  api.openapi(listPages, async (c) => {
    const query = c.req.valid("query");
    const ws = await resolveWorkspace(c, c.req.valid("param").ws);
    const ctx = await accessFor(c, ws);
    const db = c.get("db");
    const user = c.get("user");
    const view = query.view ?? "all";
    const data = await loadDirectory(db, ws, user);
    const { allFolders, rows } = data;
    const visibleFolders = allFolders.filter((f) => roleOnFolder(ctx, f) !== "none");
    const allPages = rows
      .map((s) => ({ site: s, role: roleFor(ctx, s) }))
      .filter((r) => r.role !== "none");

    let open: Folder | null = null;
    if (query.folder) {
      open = visibleFolders.find((f) => f.id === query.folder) ?? null;
      if (!open) throw notFound("No such folder");
    }
    const { fRows, pRows } = directorySelection(
      { ...data, open, user, ctx, view, visibleFolders, allPages },
      query,
    );
    const sort = query.sort === "name" ? byName : byRecent;
    const [folderRows, pageRows, current] = await Promise.all([
      folderItems(c, ctx, fRows),
      pageItems(c, ctx, pRows),
      open ? folderItems(c, ctx, [open]) : [],
    ]);
    const outFolders = folderRows.toSorted(sort);
    const outPages = pageRows.toSorted(sort);
    const breadcrumb = breadcrumbs(open, visibleFolders);
    const folder = current[0] ?? null;
    if (query.activity) {
      const scope = outPages.filter((p) => atLeast(p.role, "edit")).map((p) => p.id);
      const source = activitySource(ws);
      const map = await directoryActivity(c.env.DB, ws.workspace.id, { ids: scope, source });
      return c.json(
        {
          folder,
          breadcrumb,
          folders: outFolders,
          pages: outPages.map((p) => ({ ...p, activity: map.get(p.id) })),
        },
        200,
      );
    }
    return c.json({ folder, breadcrumb, folders: outFolders, pages: outPages }, 200);
  });
}
