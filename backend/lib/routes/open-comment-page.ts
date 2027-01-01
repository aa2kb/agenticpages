import { and, eq } from "drizzle-orm";
import type { Context } from "hono";

import { sites } from "../../db/schema";
import type { Site, Workspace } from "../../db/schema";
import { notFound } from "../helpers/errors";
import { atLeast, pageRole } from "../services/permissions";
import type { PageRole } from "../services/permissions";
import type { AppEnv } from "../types";
import type { Viewer } from "./comment-team";
import { team } from "./comment-team";
import type { Identity } from "./identify";
import { pageIdentity } from "./page-identity";
import { whoOf } from "./who-of";
import { workspaceOf } from "./workspace-of";

/** The page by id (or name), the caller and their role. Pages you can't open look missing. */

export async function openPage(
  c: Context<AppEnv>,
  ref: string,
): Promise<{ site: Site; ws: Workspace | null; who: Identity; role: PageRole; viewer: Viewer }> {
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
  if (!site) throw notFound("No such page");
  const who = await pageIdentity(c, site);
  const ws = await workspaceOf(db, site);
  const role = await pageRole(db, site, whoOf(who));
  if (!atLeast(role, "view")) throw notFound("No such page");
  const { teamIds, teamEmails } = await team(db, ws, site);
  return { site, ws, who, role, viewer: { who, role, teamIds, teamEmails } satisfies Viewer };
}
