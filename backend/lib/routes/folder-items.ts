import { and, count, eq, isNull, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { Context } from "hono";

import { folderMembers, sites, users } from "../../db/schema";
import type { Folder } from "../../db/schema";
import type { FolderSchema } from "../contracts/directory";
import type { Db } from "../helpers/db";
import type { z } from "../helpers/openapi";
import { requireRow } from "../helpers/require-row";
import { openFolderId } from "../services/permissions";
import type { AccessCtx } from "../services/permissions";
import { requireVisibleRole } from "../services/require-visible-role";
import { starredItems } from "../services/starred-items";
import type { AppEnv } from "../types";
import { folderFlags } from "./folder-flags";
import { folderReader } from "./folder-reader";
import { person } from "./person";
import { roleOnFolder } from "./role-on-folder";
import { usersById } from "./users-by-id";
import { values } from "./values";

/** The number of active pages in each folder. */
async function pageCounts(
  db: Db,
  workspaceId: string,
  ids: SQL,
): Promise<{ id: string | null; n: number }[]> {
  return db
    .select({ id: sites.folderId, n: count() })
    .from(sites)
    .where(
      and(
        eq(sites.workspaceId, workspaceId),
        sql`${sites.folderId} in ${ids}`,
        eq(sites.status, "active"),
        isNull(sites.archivedAt),
      ),
    )
    .groupBy(sites.folderId);
}

/** Attach permissions, ownership, stars and counts to visible folders. */
export async function folderItems(
  c: Context<AppEnv>,
  ctx: AccessCtx,
  rows: Folder[],
): Promise<z.infer<typeof FolderSchema>[]> {
  const db = c.get("db");
  if (rows.length === 0) return [];
  // Pass the workspace’s drive IDs as a single parameter.
  const ids = values(rows.map((f) => f.id));
  const workspaceId = requireRow(ctx.workspace).id;
  const ownerIds = rows.map((row) => row.ownerId);
  const [owners, mc, pc, starred] = await Promise.all([
    usersById(db, ownerIds),
    db
      .select({ id: folderMembers.folderId, n: count() })
      .from(folderMembers)
      .innerJoin(users, and(eq(users.id, folderMembers.userId), isNull(users.deletedAt)))
      .where(sql`${folderMembers.folderId} in ${ids}`)
      .groupBy(folderMembers.folderId),
    pageCounts(db, workspaceId, ids),
    starredItems(db, c.get("user").id, { ids: rows.map((f) => f.id), type: "folder" }),
  ]);
  const members = new Map(mc.map((r) => [r.id, r.n]));
  const pages = new Map(pc.map((r) => [r.id, r.n]));
  const caller = { who: c.get("user"), wsRole: ctx.wsRole };
  return rows.map((folderRow) => ({
    id: folderRow.id,
    name: folderRow.name,
    kind: folderRow.kind,
    parentId: openFolderId(ctx, folderRow.parentId),
    ...folderFlags(folderRow, roleOnFolder(ctx, folderRow)),
    owner: person(
      folderReader(caller, roleOnFolder(ctx, folderRow)),
      owners.get(folderRow.ownerId),
      folderRow.ownerId,
    ),
    role: requireVisibleRole(roleOnFolder(ctx, folderRow)),
    memberCount: members.get(folderRow.id) ?? 0,
    pageCount: pages.get(folderRow.id) ?? 0,
    starred: starred.has(folderRow.id),
    createdAt: folderRow.createdAt.toISOString(),
    updatedAt: folderRow.updatedAt.toISOString(),
  }));
}
