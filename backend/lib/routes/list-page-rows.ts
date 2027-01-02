import type { OpenAPIHono } from "@hono/zod-openapi";
import type { SQL } from "drizzle-orm";
import { and, count, desc, eq, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";

import { folders, sites } from "../../db/schema";
import type { User } from "../../db/schema";
import { listPageRows } from "../contracts/page-list";
import type { Db } from "../helpers/db";
import { notFound } from "../helpers/errors";
import { requireRow } from "../helpers/require-row";
import { pageMeta } from "../helpers/schemas";
import { folderRole, openFolderId, roleFor } from "../services/permissions";
import type { AccessCtx } from "../services/permissions";
import { resolveWorkspace } from "../services/workspaces";
import type { WsAccess } from "../services/workspaces";
import type { AppEnv } from "../types";
import { directoryAccess } from "./directory-access";
import { pageRow, rowFields } from "./page-row";
import { values } from "./values";

type Scope = {
  ctx: AccessCtx | null;
  ws: WsAccess;
  user: User;
  visible: string[];
  view: string | undefined;
};
async function checkFolder(db: Db, folder: string, { ctx, visible, ws }: Scope): Promise<void> {
  if (ctx) {
    if (!visible.includes(folder)) throw notFound("No such folder");
    return;
  }
  const [found] = await db
    .select({ id: folders.id })
    .from(folders)
    .where(and(eq(folders.workspaceId, ws.workspace.id), eq(folders.id, folder)))
    .limit(1);

  if (!found) throw notFound("No such folder");
}
function pageScope({ view, ws, visible, user, ctx }: Scope): SQL | undefined {
  // Apply membership before LIMIT and COUNT. All non-private audiences include active workspace members.
  const archive = view === "archive";
  // Archive stays limited to editors. Exclude read-only roots before counting and paging.
  const permittedFolders =
    archive && ctx
      ? visible.filter((id) =>
          ws.admin ? !ctx.otherPersonal.has(id) : folderRole(ctx, id) === "edit",
        )
      : visible;
  const allowed = ctx
    ? or(
        eq(sites.ownerId, user.id),
        ws.admin ? isNull(sites.folderId) : undefined,
        sql`${sites.folderId} in ${values(permittedFolders)}`,
        archive
          ? undefined
          : or(
              ne(sites.accessLevel, "private"),
              sql`${sites.id} in ${values([...ctx.shareRoles.keys()])}`,
            ),
      )
    : sql`not exists (select 1 from folders f where f.id = ${sites.folderId} and f.personal = 1 and f.owner_id <> ${user.id})`;

  return allowed;
}
function driveScope(db: Db, folder: string | undefined, { ws, user }: Scope): SQL | undefined {
  if (folder) return eq(sites.folderId, folder);
  const wid = ws.workspace.id;
  const drives = db
    .select({ id: folders.id })
    .from(folders)
    .where(
      and(
        eq(folders.workspaceId, wid),
        eq(folders.ownerId, user.id),
        sql`${folders.personal} = 1 AND ${folders.kind} = 'drive'`,
      ),
    );
  return or(
    and(isNull(sites.folderId), eq(sites.ownerId, user.id)),
    inArray(sites.folderId, drives),
  );
}
function rowConditions(
  db: Db,
  scope: Scope,
  inputs: { folder: string | undefined; starred: SQL<number> },
): SQL | undefined {
  const { view, ws } = scope;
  const { folder, starred } = inputs;
  const allowed = pageScope(scope);
  const archive = view === "archive";
  const drive = driveScope(db, folder, scope);
  return and(
    eq(sites.workspaceId, ws.workspace.id),
    eq(sites.status, "active"),
    allowed,
    archive ? isNotNull(sites.archivedAt) : isNull(sites.archivedAt),
    view === "starred" ? starred : undefined,
    view === "all" ? drive : undefined,
  );
}
/** Register the membership-filtered, paginated page listing. */
export function registerPageRows(api: OpenAPIHono<AppEnv>): void {
  api.openapi(listPageRows, async (c) => {
    const { view, folder, page, limit } = c.req.valid("query");
    const ws = await resolveWorkspace(c, c.req.valid("param").ws);
    const db = c.get("db");
    const user = c.get("user");
    const ctx = await directoryAccess(c, ws);
    const visible = ctx
      ? [...ctx.folderParents.keys()].filter((id) => ws.admin || folderRole(ctx, id) !== "none")
      : [];
    const scope = { ctx, ws, visible, user, view };
    if (folder) await checkFolder(db, folder, scope);
    const starred = sql<number>`exists (select 1 from stars where user_id=${user.id} and item_type='page' and item_id=${sites.id})`;
    const where = rowConditions(db, scope, { folder, starred });
    const [rows, [total]] = await Promise.all([
      db
        .select({ ...rowFields, starred })
        .from(sites)
        .where(where)
        .orderBy(desc(sites.updatedAt), sites.id)
        .limit(limit)
        .offset((page - 1) * limit),
      db.select({ n: count() }).from(sites).where(where),
    ]);
    const pages = rows.flatMap((pageSite) => {
      const role = ctx ? roleFor(ctx, pageSite) : "manage";
      const folderId = ctx ? openFolderId(ctx, pageSite.folderId) : pageSite.folderId;
      return role === "none"
        ? []
        : [
            pageRow(
              c,
              { ...pageSite, folderId },
              {
                role,
                starred: Boolean(pageSite.starred),
                workspace: ws.workspace.workspaceSubdomain,
              },
            ),
          ];
    });
    return c.json({ pages, page: pageMeta(requireRow(total).n, page, limit) }, 200);
  });
}
