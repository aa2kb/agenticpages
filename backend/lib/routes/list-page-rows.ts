import type { OpenAPIHono } from "@hono/zod-openapi";
import { count, desc, sql } from "drizzle-orm";

import { sites } from "../../db/schema";
import { listPageRows } from "../contracts/page-rows";
import { notFound } from "../helpers/errors";
import { requireRow } from "../helpers/require-row";
import { pageMeta } from "../helpers/schemas";
import { inheritedFrom } from "../services/inherited-from";
import { openFolderId, roleFor } from "../services/permissions";
import { resolveWorkspace } from "../services/workspaces";
import type { AppEnv } from "../types";
import { directoryAccess } from "./directory-access";
import { externalFor } from "./external-for";
import { pageRow, rowFields } from "./page-row";
import { rowsIn } from "./page-rows-scope";

/** Register the membership-filtered, paginated page listing. */
export function registerPageRows(api: OpenAPIHono<AppEnv>): void {
  api.openapi(listPageRows, async (c) => {
    const query = c.req.valid("query");
    const { view, folder, sort, page, limit } = query;
    const ws = await resolveWorkspace(c, c.req.valid("param").ws);
    const db = c.get("db");
    const user = c.get("user");
    const [ctx, others] = await Promise.all([directoryAccess(c, ws), externalFor(db, user, view)]);
    if (folder && openFolderId(ctx, folder) === null) throw notFound("No such folder");
    const external = new Map(others.map((entry) => [entry.site.id, entry]));
    const where = await rowsIn(db, { ctx, ws, user }, { ...query, external: [...external.keys()] });
    const starred = sql<number>`exists (select 1 from stars where user_id=${user.id} and item_type='page' and item_id=${sites.id})`;
    const order = sort === "name" ? sql`lower(${sites.name})` : desc(sites.updatedAt);
    const [rows, [total]] = await Promise.all([
      db
        .select({ ...rowFields, starred })
        .from(sites)
        .where(where)
        .orderBy(order, sites.id)
        .limit(limit)
        .offset((page - 1) * limit),
      db.select({ n: count() }).from(sites).where(where),
    ]);
    const shown = rows.map((row) => ({ ...row, folderId: openFolderId(ctx, row.folderId) }));
    const inherited = await inheritedFrom(
      db,
      ctx,
      shown.map((row) => row.folderId),
    );
    const pages = shown.flatMap((pageSite, index) => {
      const other = external.get(pageSite.id);
      const role = other?.role ?? roleFor(ctx, requireRow(rows[index]));
      if (role === "none") return [];
      return [
        pageRow(c, pageSite, {
          role,
          starred: Boolean(pageSite.starred),
          workspace: (other ?? ws).workspace.workspaceSubdomain,
          external: other ? { workspaceName: other.workspace.name } : null,
          inheritedFrom: inherited.get(pageSite.folderId ?? ""),
        }),
      ];
    });
    return c.json({ pages, page: pageMeta(requireRow(total).n, page, limit) }, 200);
  });
}
