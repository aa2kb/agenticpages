import { and, eq, sql } from "drizzle-orm";
import type { Context } from "hono";

import { folders, workspaces } from "../../db/schema";
import type { Db } from "../helpers/db";
import { forbidden, notFound } from "../helpers/errors";
import { atLeast, folderRole, loadAccess } from "../services/permissions";
import type { WsAccess } from "../services/workspaces";
import type { AppEnv } from "../types";

async function requireFolderEditor(
  db: Db,
  user: { id: string; email: string },
  parentFolder: { workspaceId: string; id: string },
): Promise<void> {
  const workspaceId = parentFolder.workspaceId;
  const [ws] = await db.select().from(workspaces).where(eq(workspaces.id, workspaceId)).limit(1);
  const ctx = await loadAccess(db, ws ?? null, { userId: user.id, email: user.email });
  if (!atLeast(folderRole(ctx, parentFolder.id), "edit")) {
    throw forbidden("You can only view this folder");
  }
}
/** A manager cannot file another person's page in a personal folder. */

export async function folderForWrite(
  c: Context<AppEnv>,
  ws: WsAccess,
  { folderId, siteOwner }: { folderId: string | null | undefined; siteOwner: string },
): Promise<string> {
  const workspaceId = ws.workspace.id;
  const db = c.get("db");
  const user = c.get("user");
  const target = folderId
    ? eq(folders.id, folderId)
    : and(eq(folders.ownerId, user.id), sql`${folders.personal} = 1 AND ${folders.kind} = 'drive'`);
  const [parentFolder] = await db
    .select()
    .from(folders)
    .where(and(eq(folders.workspaceId, workspaceId), target))
    .limit(1);
  if (!parentFolder || (parentFolder.personal && parentFolder.ownerId !== user.id)) {
    throw notFound("No such folder in this workspace");
  }
  if (parentFolder.personal && siteOwner !== user.id) {
    throw forbidden("Only your own pages can go in your Personal Drive");
  }
  if (ws.admin || parentFolder.ownerId === user.id) return parentFolder.id;

  await requireFolderEditor(db, user, parentFolder);
  return parentFolder.id;
}
