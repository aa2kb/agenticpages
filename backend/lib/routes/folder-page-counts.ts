import { and, count, eq, isNull, or } from "drizzle-orm";

import { sites } from "../../db/schema";
import type { Folder } from "../../db/schema";
import type { Db } from "../helpers/db";
import { isIn } from "../helpers/is-in";
import { isOwnDrive } from "./is-own-drive";
import { unfiledPages } from "./unfiled-pages";

type Scope = { workspaceId: string; userId: string };

/** The number of active pages that each folder lists for this person. Folders without pages are left out. */
export async function folderPageCounts(
  db: Db,
  { workspaceId, userId }: Scope,
  rows: readonly Folder[],
): Promise<ReadonlyMap<string, number>> {
  const ownDrive = rows.find((row) => isOwnDrive(row, userId));
  const filed = isIn(
    sites.folderId,
    rows.map((row) => row.id),
  );
  const found = await db
    .select({ id: sites.folderId, pages: count() })
    .from(sites)
    .where(
      and(
        eq(sites.workspaceId, workspaceId),
        ownDrive ? or(filed, unfiledPages(userId)) : filed,
        eq(sites.status, "active"),
        isNull(sites.archivedAt),
      ),
    )
    .groupBy(sites.folderId);
  const counts = new Map<string, number>();
  for (const { id, pages } of found) {
    const place = id ?? ownDrive?.id;
    if (place !== undefined) counts.set(place, (counts.get(place) ?? 0) + pages);
  }
  return counts;
}
