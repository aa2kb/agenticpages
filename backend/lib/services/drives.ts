import { and, eq } from "drizzle-orm";
import { folders, folderMembers, type Workspace, type User } from "../../db/schema";
import type { Db } from "../helpers/db";
import { newId } from "../helpers/ids";
import { badRequest, notFound } from "../helpers/errors";

// Identity comes from the database. A user-controlled name never grants privileges.
export function checkDriveName(name: string) {
  const normalized = name.normalize("NFKC").replace(/\p{Default_Ignorable_Code_Point}/gu, "").trim().replace(/\s+/gu, " ");
  if (normalized.toLowerCase() === "personal drive") {
    throw badRequest("Personal Drive is reserved. Choose a different name.", "reserved_drive_name");
  }
}

// Caller has already resolved active workspace membership. Legacy grants are never promoted.
export async function joinDrive(db: Db, ws: Workspace, user: User, id: string) {
  const [drive] = await db
    .select()
    .from(folders)
    .where(and(eq(folders.workspaceId, ws.id), eq(folders.id, id), eq(folders.kind, "drive")));
  if (!drive || drive.personal || !id.startsWith("dr_") || drive.parentId) throw notFound("No such open drive");
  if (user.id === drive.ownerId) return false;
  const made = await db
    .insert(folderMembers)
    .values({ id: newId("fm"), userId: user.id, folderId: id, role: "editor", addedBy: user.email })
    .onConflictDoNothing()
    .returning();
  return made.length > 0;
}
