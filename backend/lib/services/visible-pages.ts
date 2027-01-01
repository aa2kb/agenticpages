import type { sql } from "drizzle-orm";
import { and, eq } from "drizzle-orm";

import type { Site } from "../../db/schema";
import { sites } from "../../db/schema";
import type { Db } from "../helpers/db";
import type { AccessCtx, PageRole } from "./page-roles";
import { roleFor } from "./role-for";

/** Pages the caller can open in a workspace, with their role. Personal pages keep their individual audience. */
export async function visiblePages(
  db: Db,
  ctx: AccessCtx,
  extra?: ReturnType<typeof sql>,
): Promise<{ site: Site; role: PageRole }[]> {
  if (!ctx.workspace) return [];
  const rows = await db
    .select()
    .from(sites)
    .where(and(eq(sites.workspaceId, ctx.workspace.id), eq(sites.status, "active"), extra));
  return rows.map((s) => ({ site: s, role: roleFor(ctx, s) })).filter((r) => r.role !== "none");
}
