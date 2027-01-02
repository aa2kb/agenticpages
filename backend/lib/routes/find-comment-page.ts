import { and, eq } from "drizzle-orm";
import type { Context } from "hono";

import { sites } from "../../db/schema";
import type { Site, Workspace } from "../../db/schema";
import { atLeast, pageRole } from "../services/permissions";
import type { PageRole } from "../services/permissions";
import type { AppEnv } from "../types";
import type { Viewer } from "./comment-team";
import { workspaceTeam } from "./comment-team";
import { commentVisibilityFor } from "./comment-visibility";
import type { Identity } from "./identify";
import { pageIdentity } from "./page-identity";
import { whoOf } from "./who-of";
import { workspaceOf } from "./workspace-of";

export type CommentPage = {
  site: Site;
  ws: Workspace | null;
  who: Identity;
  role: PageRole;
  viewer: Viewer;
};

/** The page by id (or name), the caller and their role. Null when the caller can't open it. */
export async function findPage(c: Context<AppEnv>, ref: string): Promise<CommentPage | null> {
  const db = c.get("db");
  const [site] = await db
    .select()
    .from(sites)
    .where(
      and(
        ref.startsWith("st_") ? eq(sites.id, ref) : eq(sites.subdomain, ref.toLowerCase()),
        eq(sites.status, "active"),
      ),
    )
    .limit(1);
  if (!site) return null;
  const who = await pageIdentity(c, site);
  const ws = await workspaceOf(db, site);
  const role = await pageRole(db, site, whoOf(who));
  if (!atLeast(role, "view")) return null;
  const team = await workspaceTeam(db, ws);
  const visibility = commentVisibilityFor(site, ws);
  const viewer = { ...team, who, role, ownerId: site.ownerId, visibility };
  return { site, ws, who, role, viewer };
}
