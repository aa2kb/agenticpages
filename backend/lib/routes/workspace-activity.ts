import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, count, desc, eq, lt, sql } from "drizzle-orm";

import { activity } from "../../db/schema";
import { listActivity } from "../contracts/workspace-members";
import { paused } from "../helpers/read-only";
import { pageMeta } from "../helpers/schemas";
import { requireWsAdmin } from "../services/workspaces";
import type { AppEnv } from "../types";

const DAY_MS = 86_400_000;
const RETENTION_MS = 365 * DAY_MS;
/** Trim expired activity and return the visible page of events. */
export function registerWorkspaceActivity(api: OpenAPIHono<AppEnv>): void {
  api.openapi(listActivity, async (c) => {
    const access = await requireWsAdmin(c, c.req.valid("param").ws);
    const { page, limit } = c.req.valid("query");
    const db = c.get("db");
    // Keep the feed to a year.
    if (!paused(c.env)) {
      const cutoff = new Date(Date.now() - RETENTION_MS);
      await db
        .delete(activity)
        .where(and(eq(activity.workspaceId, access.workspace.id), lt(activity.createdAt, cutoff)));
    }
    const userId = c.get("user").id;
    const scope = and(
      eq(activity.workspaceId, access.workspace.id),
      sql`not exists (select 1 from sites s join folders f on s.folder_id=f.id
           where s.id=${activity.targetId} and f.personal=1 and f.owner_id<>${userId})`,
      sql`not exists (select 1 from folders f where f.id=${activity.targetId} and f.personal=1 and f.owner_id<>${userId})`,
    );
    const [[total], rows] = await Promise.all([
      db.select({ n: count() }).from(activity).where(scope),
      db
        .select()
        .from(activity)
        .where(scope)
        .orderBy(desc(activity.createdAt))
        .limit(limit)
        .offset((page - 1) * limit),
    ]);
    const totalCount = total?.n ?? 0;
    return c.json(
      {
        activity: rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })),
        page: pageMeta(totalCount, page, limit),
      },
      200,
    );
  });
}
