import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, eq } from "drizzle-orm";

import { folders, sites, stars } from "../../db/schema";
import type { Folder, Site, User } from "../../db/schema";
import { listPages } from "../contracts/page-list";
import type { Db } from "../helpers/db";
import { notFound } from "../helpers/errors";
import { directoryActivity } from "../services/directory-activity";
import { atLeast, roleFor } from "../services/permissions";
import { isSharedView } from "../services/shared-views";
import { resolveWorkspace } from "../services/workspaces";
import type { WsAccess } from "../services/workspaces";
import type { AppEnv } from "../types";
import { accessFor } from "./access-for";
import { activitySource } from "./activity-source";
import { breadcrumbs } from "./breadcrumbs";
import { directorySelection } from "./directory-selection";
import { folderItems } from "./folder-items";
import { pageItems } from "./page-items";
import { roleOnFolder } from "./role-on-folder";
import { sharedItems } from "./shared-items";

const byName = <T extends { name: string }>(left: T, right: T): number =>
  left.name.localeCompare(right.name, undefined, { sensitivity: "base" });
const byRecent = <T extends { updatedAt: string }>(left: T, right: T): number =>
  right.updatedAt.localeCompare(left.updatedAt);

type Directory = { allFolders: Folder[]; rows: Site[]; starredIds: Set<string> };
async function loadDirectory(db: Db, ws: WsAccess, user: User): Promise<Directory> {
  const [allFolders, rows, starredRows] = await Promise.all([
    db.select().from(folders).where(eq(folders.workspaceId, ws.workspace.id)),
    db
      .select()
      .from(sites)
      .where(and(eq(sites.workspaceId, ws.workspace.id), eq(sites.status, "active"))),
    db.select().from(stars).where(eq(stars.userId, user.id)),
  ]);
  return {
    allFolders,
    rows,
    starredIds: new Set(starredRows.map((star) => `${star.itemType}:${star.itemId}`)),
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
    const [{ allFolders, rows, starredIds }, shared] = await Promise.all([
      loadDirectory(db, ws, user),
      isSharedView(view) ? sharedItems(db, { ctx, user }, view) : null,
    ]);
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
      { open, user, view, visibleFolders, allPages, starredIds, shared },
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
    const answer = {
      folder: current[0] ?? null,
      breadcrumb: breadcrumbs(open, visibleFolders),
      folders: outFolders,
      pages: outPages,
    };
    if (!query.activity) return c.json(answer, 200);
    const scope = outPages.filter((p) => atLeast(p.role, "edit")).map((p) => p.id);
    const source = activitySource(ws);
    const map = await directoryActivity(c.env.DB, ws.workspace.id, { ids: scope, source });
    return c.json(
      { ...answer, pages: outPages.map((p) => ({ ...p, activity: map.get(p.id) })) },
      200,
    );
  });
}
