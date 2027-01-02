import type { OpenAPIHono } from "@hono/zod-openapi";
import { sql } from "drizzle-orm";

import { listViewers } from "../contracts/share-access";
import { rows as selectRows } from "../helpers/db";
import { pageMeta } from "../helpers/schemas";
import { viewerUrl } from "../services/siteviews";
import type { AppEnv } from "../types";
import { inSelectedWorkspace } from "./selected-workspace";

/** List the most recent verification and site count for each viewer. */
export function registerListViewers(api: OpenAPIHono<AppEnv>): void {
  api.openapi(listViewers, async (c) => {
    const { page, limit, workspace: wanted } = c.req.valid("query");
    const user = c.get("user");
    const mine = user.isAdmin ? sql`` : sql` and s.owner_id = ${user.id}`;
    const where = sql`${mine}${await inSelectedWorkspace(c, wanted)}`;
    const db = c.get("db");
    const [total] = await selectRows<{ n: number }>(
      db,
      sql`select count(distinct v.email) as n from viewer_activity v join sites s on s.id = v.site_id where s.status = 'active'${where}`,
    );
    const rows = await selectRows<{
      email: string;
      siteCount: number;
      siteId: string;
      siteName: string;
      subdomain: string;
      workspace: string | null;
      lastVerifiedAt: number;
    }>(
      db,
      sql`WITH recent AS (
        SELECT v.email, s.id AS "siteId", s.name AS "siteName", s.subdomain, w.workspace_subdomain AS workspace,
          v.verified_at AS "lastVerifiedAt", count(*) OVER (PARTITION BY v.email) AS "siteCount",
          row_number() OVER (PARTITION BY v.email ORDER BY v.verified_at DESC, s.id) AS position
        FROM viewer_activity v JOIN sites s ON s.id=v.site_id LEFT JOIN workspaces w ON w.id=s.workspace_id
        WHERE s.status='active'${where}
      ) SELECT * FROM recent WHERE position=1 ORDER BY "lastVerifiedAt" DESC, email LIMIT ${limit} OFFSET ${(page - 1) * limit}`,
    );
    const viewers = rows.map((row) => ({
      email: row.email,
      siteCount: row.siteCount,
      lastSite: {
        id: row.siteId,
        name: row.siteName,
        host: new URL(viewerUrl(c.env, row, row.workspace)).hostname,
      },
      lastVerifiedAt: new Date(row.lastVerifiedAt).toISOString(),
    }));
    return c.json({ viewers, page: pageMeta(total?.n ?? 0, page, limit) }, 200);
  });
}
