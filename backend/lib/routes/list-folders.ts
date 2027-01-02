import type { OpenAPIHono } from "@hono/zod-openapi";
import type { SQL } from "drizzle-orm";
import { and, count, desc, eq, isNull, not, or, sql } from "drizzle-orm";

import { folders } from "../../db/schema";
import { listFolders } from "../contracts/folder-list";
import type { Db } from "../helpers/db";
import { notFound } from "../helpers/errors";
import { isIn } from "../helpers/is-in";
import { requireRow } from "../helpers/require-row";
import { pageMeta } from "../helpers/schemas";
import { loadAccess, openFolderId } from "../services/permissions";
import type { AccessCtx } from "../services/permissions";
import { sharedFolders } from "../services/shared-folders";
import { sharedScope } from "../services/shared-scope";
import { isSharedView } from "../services/shared-views";
import { resolveWorkspace } from "../services/workspaces";
import type { AppEnv } from "../types";
import { containsText } from "./contains-text";
import { folderItems } from "./folder-items";

type Query = { view: string; parent?: string | undefined; q?: string | undefined };

async function inView(db: Db, ctx: AccessCtx, query: Query): Promise<SQL | undefined> {
  const { view, parent, q: search } = query;
  const visible = [...ctx.folderParents.keys()].filter((id) => openFolderId(ctx, id) !== null);
  const within = parent ? eq(folders.parentId, parent) : undefined;
  const opened = and(isIn(folders.id, visible), within, containsText(search, [folders.name]));
  if (isSharedView(view)) return and(opened, sharedFolders(await sharedScope(db, ctx), view));
  if (view === "starred") {
    return and(
      opened,
      sql`exists (select 1 from stars where user_id = ${ctx.userId} and item_type = 'folder' and item_id = ${folders.id})`,
    );
  }
  // A folder whose drive the caller cannot open stands at the top level, as in the directory.
  const top = or(isNull(folders.parentId), not(isIn(folders.parentId, visible)));
  return parent || search ? opened : and(opened, top);
}

/** Register the paged list of folders and drives. */
export function registerListFolders(api: OpenAPIHono<AppEnv>): void {
  api.openapi(listFolders, async (c) => {
    const query = c.req.valid("query");
    const { parent, sort, page, limit } = query;
    const { workspace } = await resolveWorkspace(c, c.req.valid("param").ws);
    const db = c.get("db");
    const { id: userId, email } = c.get("user");
    const ctx = await loadAccess(db, workspace, { userId, email, siteIds: [] });
    if (parent && openFolderId(ctx, parent) === null) throw notFound("No such folder");
    const where = and(eq(folders.workspaceId, workspace.id), await inView(db, ctx, query));
    const order = sort === "name" ? sql`lower(${folders.name})` : desc(folders.updatedAt);
    const [rows, [total]] = await Promise.all([
      db
        .select()
        .from(folders)
        .where(where)
        .orderBy(order, folders.id)
        .limit(limit)
        .offset((page - 1) * limit),
      db.select({ n: count() }).from(folders).where(where),
    ]);
    const items = await folderItems(c, ctx, rows);
    return c.json({ folders: items, page: pageMeta(requireRow(total).n, page, limit) }, 200);
  });
}
