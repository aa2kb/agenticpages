import { and, eq } from "drizzle-orm";

import type { User, Workspace } from "../../db/schema";
import { folderMembers, folders } from "../../db/schema";
import type { Db } from "../helpers/db";
import { notFound } from "../helpers/errors";
import { newId } from "../helpers/ids";

// Caller has already resolved active workspace membership. Legacy grants are never promoted.
/** Join a workspace drive and report whether membership changed. */
export async function joinDrive(
  db: Db,
  ws: Workspace,
  { user, id }: { user: User; id: string },
): Promise<boolean> {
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

export { checkDriveName } from "./check-drive-name";
