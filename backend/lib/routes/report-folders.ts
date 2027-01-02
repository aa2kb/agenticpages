import { and, eq, or } from "drizzle-orm";

import { folders } from "../../db/schema";
import type { Folder } from "../../db/schema";
import type { Db } from "../helpers/db";

/** The workspace's folders without other people's personal ones, like the pages of `reportScope`. */
export async function reportFolders(
  db: Db,
  workspaceId: string,
  userId: string,
): Promise<Map<string, Folder>> {
  const found = await db
    .select()
    .from(folders)
    .where(
      and(
        eq(folders.workspaceId, workspaceId),
        or(eq(folders.personal, false), eq(folders.ownerId, userId)),
      ),
    );
  return new Map(found.map((folder) => [folder.id, folder]));
}
