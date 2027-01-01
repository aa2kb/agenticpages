import { and, eq } from "drizzle-orm";

import { folders, folderMembers } from "../../db/schema";
import type { Workspace, User } from "../../db/schema";
import type { Db } from "../helpers/db";
import { badRequest, notFound } from "../helpers/errors";
import { newId } from "../helpers/ids";

// Identity comes from the database. A user-controlled name never grants privileges.
/** Reject names that cannot be used for a shared drive. */
export function checkDriveName(name: string): void {
  const normalized = name
    .normalize("NFKC")
    .replaceAll(/\p{Default_Ignorable_Code_Point}/gu, "")
    .trim()
    .replaceAll(/\s+/gu, " ");
  if (normalized.toLowerCase() === "personal drive") {
    throw badRequest("Personal Drive is reserved. Choose a different name.", "reserved_drive_name");
  }
}

// Caller has already resolved active workspace membership. Legacy grants are never promoted.
/** Join a workspace drive and report whether membership changed. */
export async function joinDrive(db: Db, ws: Workspace, user: User, id: string): Promise<boolean> {
  const [drive] = await db
    .select()
    .from(folders)
    .where(and(eq(folders.workspaceId, ws.id), eq(folders.id, id), eq(folders.kind, "drive")));
  if (!drive || drive.personal || !id.startsWith("dr_") || drive.parentId) {
    throw notFound("No such open drive");
  }
  if (user.id === drive.ownerId) return false;
  const made = await db
    .insert(folderMembers)
    .values({ id: newId("fm"), userId: user.id, folderId: id, role: "editor", addedBy: user.email })
    .onConflictDoNothing()
    .returning();
  return made.length > 0;
}
