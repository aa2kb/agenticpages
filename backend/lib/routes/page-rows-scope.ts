import type { SQL } from "drizzle-orm";
import { and, eq, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";

import { folders, sites } from "../../db/schema";
import type { User } from "../../db/schema";
import type { Db } from "../helpers/db";
import { isIn } from "../helpers/is-in";
import { folderRole, openFolderId } from "../services/permissions";
import type { AccessCtx } from "../services/permissions";
import { sharedPages } from "../services/shared-pages";
import { sharedScope } from "../services/shared-scope";
import { isSharedView } from "../services/shared-views";
import type { WsAccess } from "../services/workspaces";
import { containsText } from "./contains-text";
import { unfiledPages } from "./unfiled-pages";

export type RowScope = { ctx: AccessCtx; ws: WsAccess; user: User };
export type RowQuery = {
  view: string;
  folder?: string | undefined;
  q?: string | undefined;
  /** Pages of other workspaces that belong to the view. */
  external: readonly string[];
};

/** The pages that the caller can open. All non-private audiences include active workspace members. */
function openPages({ ws, user, ctx }: RowScope): SQL | undefined {
  const opened = [...ctx.folderParents.keys()].filter((id) => openFolderId(ctx, id) !== null);
  return or(
    eq(sites.ownerId, user.id),
    ws.admin ? isNull(sites.folderId) : undefined,
    isIn(sites.folderId, opened),
    ne(sites.accessLevel, "private"),
    isIn(sites.id, [...ctx.shareRoles.keys()]),
  );
}
/** Archived pages are for editors only. Exclude read-only folders before counting and paging. */
function archivedPages({ ws, user, ctx }: RowScope): SQL | undefined {
  const edited = [...ctx.folderParents.keys()].filter((id) =>
    ws.admin ? !ctx.otherPersonal.has(id) : folderRole(ctx, id) === "edit",
  );
  return and(
    isNotNull(sites.archivedAt),
    or(
      eq(sites.ownerId, user.id),
      ws.admin ? isNull(sites.folderId) : undefined,
      isIn(sites.folderId, edited),
    ),
  );
}
/** The ID of the caller's own Personal Drive in this workspace. */
function ownDrive(db: Db, { ws, user }: RowScope): SQL {
  const drives = db
    .select({ id: folders.id })
    .from(folders)
    .where(
      and(
        eq(folders.workspaceId, ws.workspace.id),
        eq(folders.ownerId, user.id),
        sql`${folders.personal} = 1 AND ${folders.kind} = 'drive'`,
      ),
    );
  return sql`${drives}`;
}
/** The pages directly in one folder. The caller's Personal Drive also holds their pages without a folder. */
function inFolder(db: Db, scope: RowScope, folder: string): SQL | undefined {
  return or(
    eq(sites.folderId, folder),
    and(unfiledPages(scope.user.id), sql`${folder} in ${ownDrive(db, scope)}`),
  );
}
function primaryDrive(db: Db, scope: RowScope): SQL | undefined {
  return or(unfiledPages(scope.user.id), inArray(sites.folderId, ownDrive(db, scope)));
}
async function inView(
  db: Db,
  scope: RowScope,
  { view, folder }: RowQuery,
): Promise<SQL | undefined> {
  if (isSharedView(view)) return sharedPages(db, await sharedScope(db, scope.ctx), view);
  if (view === "archive") return archivedPages(scope);
  const active = and(isNull(sites.archivedAt), openPages(scope));
  if (view === "starred") {
    return and(
      active,
      sql`exists (select 1 from stars where user_id = ${scope.user.id} and item_type = 'page' and item_id = ${sites.id})`,
    );
  }
  return view === "all" && !folder ? and(active, primaryDrive(db, scope)) : active;
}

/** One condition for the rows of a view, so that the page of rows and the total always agree. */
export async function rowsIn(db: Db, scope: RowScope, query: RowQuery): Promise<SQL | undefined> {
  const { folder, q: search, external } = query;
  const inside = and(
    eq(sites.workspaceId, scope.ws.workspace.id),
    eq(sites.status, "active"),
    await inView(db, scope, query),
  );
  return and(
    or(inside, external.length > 0 ? isIn(sites.id, external) : undefined),
    folder ? inFolder(db, scope, folder) : undefined,
    containsText(search, [sites.name, sites.subdomain]),
  );
}
