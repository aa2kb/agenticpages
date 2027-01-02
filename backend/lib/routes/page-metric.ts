import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, eq, sql } from "drizzle-orm";

import { sites, users } from "../../db/schema";
import type { Site, User } from "../../db/schema";
import type { Person } from "../contracts/directory";
import { getPageMetric } from "../contracts/page-list";
import type { Db } from "../helpers/db";
import type { z } from "../helpers/openapi";
import { pageCounts } from "../services/page-metrics";
import { atLeast, roleFor } from "../services/permissions";
import type { PageRole } from "../services/permissions";
import { resolveWorkspace } from "../services/workspaces";
import type { AppEnv } from "../types";
import { activitySource } from "./activity-source";
import { directoryAccess } from "./directory-access";
import { accessFields } from "./page-row";
import { person } from "./person";
import { values } from "./values";

async function pageOwners(
  db: Db,
  who: User,
  allowed: { site: Pick<Site, "id" | "ownerId">; role: PageRole }[],
): Promise<{ id: string; owner: z.infer<typeof Person> }[]> {
  const people = await db
    .select({
      id: users.id,
      email: users.email,
      firstName: users.firstName,
      lastName: users.lastName,
      profileImageUrl: users.profileImageUrl,
    })
    .from(users)
    .where(sql`${users.id} in ${values(allowed.map((r) => r.site.ownerId))}`);
  const owners = new Map(people.map((u) => [u.id, u]));
  const items = allowed.map(({ site, role }) => ({
    id: site.id,
    owner: person({ who, role }, owners.get(site.ownerId), site.ownerId),
  }));

  return items;
}
/** Register metric reads restricted to the caller’s visible pages. */
export function registerPageMetric(api: OpenAPIHono<AppEnv>): void {
  api.openapi(getPageMetric, async (c) => {
    const { ws: ref, metric } = c.req.valid("param");
    const requested = [...new Set(c.req.valid("query").ids.split(","))];
    const ws = await resolveWorkspace(c, ref);
    const db = c.get("db");
    const source = activitySource(ws);
    const [rows, ctx] = await Promise.all([
      db
        .select(accessFields)
        .from(sites)
        .where(
          and(
            eq(sites.workspaceId, ws.workspace.id),
            eq(sites.status, "active"),
            sql`${sites.id} in ${values(requested)}`,
          ),
        ),
      directoryAccess(c, ws, requested),
    ]);
    const allowed = rows
      .map((site) => ({ site, role: roleFor(ctx, site) }))
      .filter((r) => r.role !== "none");
    const editors = allowed.filter((r) => atLeast(r.role, "edit")).map((r) => r.site.id);
    if (metric === "owners") {
      if (allowed.length === 0) return c.json({ source, items: [] }, 200);
      const items = await pageOwners(db, c.get("user"), allowed);
      return c.json({ source, items }, 200);
    }
    const ids =
      metric === "guests" || metric === "open-comments" ? allowed.map((r) => r.site.id) : editors;
    const items =
      ids.length > 0
        ? await pageCounts(c.env.DB, ws.workspace, {
            metric,
            ids,
            editors,
            source,
            email: c.get("user").email.toLowerCase(),
          })
        : [];
    return c.json({ source, items }, 200);
  });
}
