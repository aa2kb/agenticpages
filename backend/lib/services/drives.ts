import { and, eq } from "drizzle-orm";
import { folders, folderMembers, type Workspace, type User } from "../../db/schema";
import type { Db } from "../helpers/db";
import { newId } from "../helpers/ids";
import { notFound } from "../helpers/errors";

export const defaultDrive = (id: string) => "dr_" + id;
export async function ensureDrive(db: Db, ws: Workspace) {
  const id = defaultDrive(ws.id);
  await db.insert(folders).values({ id, workspaceId: ws.id, ownerId: ws.ownerId, name: "Main drive", kind: "drive" }).onConflictDoNothing();
  return id;
}

// Caller has already resolved active workspace membership. Legacy grants are never promoted.
export async function joinDrive(db: Db, ws: Workspace, user: User, id: string) {
  const [drive] = await db
    .select()
    .from(folders)
    .where(and(eq(folders.workspaceId, ws.id), eq(folders.id, id), eq(folders.kind, "drive")));
  if (!drive || !id.startsWith("dr_") || drive.parentId) throw notFound("No such open drive");
  if (user.id === drive.ownerId) return false;
  const made = await db
    .insert(folderMembers)
    .values({ id: newId("fm"), userId: user.id, folderId: id, role: "editor", addedBy: user.email })
    .onConflictDoNothing()
    .returning();
  return made.length > 0;
}
