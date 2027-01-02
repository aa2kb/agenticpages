import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, count, desc, eq, sql } from "drizzle-orm";

import { sites, workspaces } from "../../db/schema";
import type { Site } from "../../db/schema";
import { listSites, listLinks } from "../contracts/site-list";
import { reserved } from "../contracts/site-settings";
import { rows as selectRows } from "../helpers/db";
import { forbidden } from "../helpers/errors";
import { RESERVED_LABELS, reservedExtra } from "../helpers/reserved";
import { pageMeta } from "../helpers/schemas";
import { loadAccess, openFolderId } from "../services/permissions";
import { siteView, viewerUrl } from "../services/siteviews";
import { resolveWorkspace } from "../services/workspaces";
import type { AppEnv } from "../types";
import { inSelectedWorkspace } from "./selected-workspace";

function registerListSites(api: OpenAPIHono<AppEnv>): void {
  api.openapi(listSites, async (c) => {
    const { page, limit, all, workspace } = c.req.valid("query");
    const user = c.get("user");
    if (all === "true" && !user.isAdmin) throw forbidden("Only admins can list every site");
    const db = c.get("db");
    const selected = all === "true" ? null : await resolveWorkspace(c, workspace ?? "current");
    const wsId = selected?.workspace.id ?? null;
    const where = and(
      eq(sites.status, "active"),
      wsId === null ? undefined : and(eq(sites.ownerId, user.id), eq(sites.workspaceId, wsId)),
    );
    const [{ n: totalCount } = { n: 0 }] = await db.select({ n: count() }).from(sites).where(where);
    const rows = await db
      .select({ site: sites, label: workspaces.workspaceSubdomain })
      .from(sites)
      .leftJoin(workspaces, eq(workspaces.id, sites.workspaceId))
      .where(where)
      .orderBy(desc(sites.createdAt))
      .limit(limit)
      .offset((page - 1) * limit);
    const who = { userId: user.id, email: user.email, siteIds: [] };
    const ctx = selected ? await loadAccess(db, selected.workspace, who) : null;
    return c.json(
      {
        sites: rows.map(({ site, label }) => {
          const folderId = ctx ? openFolderId(ctx, site.folderId) : null;
          const shown = { ...site, folderId };
          return siteView(c.env, shown, { currentVersion: undefined, workspace: label });
        }),
        page: pageMeta(totalCount, page, limit),
      },
      200,
    );
  });
}

function registerListLinks(api: OpenAPIHono<AppEnv>): void {
  api.openapi(listLinks, async (c) => {
    const { page, limit, workspace: wanted } = c.req.valid("query");
    const user = c.get("user");
    const db = c.get("db");
    const mine = user.isAdmin ? sql`` : sql` and s.owner_id = ${user.id}`;
    const where = sql`${mine}${await inSelectedWorkspace(c, wanted)}`;
    const [total] = await selectRows<{ n: number }>(
      db,
      sql`select count(*) as n from sites s where s.status = 'active'${where}`,
    );
    const rows = await selectRows<{
      id: string;
      name: string;
      subdomain: string;
      accessLevel: Site["accessLevel"];
      activeVersion: number | null;
      createdAt: number;
      workspace: string | null;
      ownerId: string;
      ownerEmail: string;
      ownerFirstName: string | null;
      ownerLastName: string | null;
      viewerCount: number;
    }>(
      db,
      sql`select s.id, s.name, s.subdomain, w.workspace_subdomain as workspace, s.access_level as "accessLevel", s.active_version as "activeVersion", s.created_at as "createdAt",
        u.id as "ownerId", u.email as "ownerEmail", u.first_name as "ownerFirstName", u.last_name as "ownerLastName",
        (select count(distinct email) from viewer_activity where site_id = s.id) as "viewerCount"
      from sites s join users u on u.id = s.owner_id left join workspaces w on w.id = s.workspace_id
      where s.status = 'active'${where}
      order by s.created_at desc limit ${limit} offset ${(page - 1) * limit}`,
    );
    const links = rows.map(({ workspace, ...row }) => {
      const url = viewerUrl(c.env, row, workspace);
      return {
        ...row,
        host: new URL(url).hostname,
        url,
        createdAt: new Date(row.createdAt).toISOString(),
        viewerCount: row.viewerCount,
      };
    });
    return c.json({ links, page: pageMeta(total?.n ?? 0, page, limit) }, 200);
  });
}

/** Register sites, links and reserved names. */
export function registerSiteLists(api: OpenAPIHono<AppEnv>): void {
  registerListSites(api);
  registerListLinks(api);
  api.openapi(reserved, (c) =>
    c.json(
      {
        reserved: [...new Set([...RESERVED_LABELS, ...reservedExtra(c.env)])].toSorted(),
        rules:
          "3 to 63 lowercase letters, numbers or hyphens; not starting or ending with a hyphen; no two hyphens in a row. Names starting with clkmail, clk-, clk. or xn-- are reserved too.",
      },
      200,
    ),
  );
}
