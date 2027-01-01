/** Workspaces, members and the activity feed (docs/features/team-workspaces.md). */

import { activity } from "../../db/schema";
import type { Db } from "../helpers/db";
import { newId } from "../helpers/ids";

/** Add a workspace activity entry for the affected resource. */
export async function logActivity(
  db: Db,
  workspaceId: string | null | undefined,

  {
    actorEmail,
    action,
    targetType,
    targetId,
    targetName,
  }: {
    actorEmail: string;
    action: string;
    targetType?: string;
    targetId?: string;
    targetName?: string;
  },
): Promise<void> {
  if (!workspaceId) return;
  await db.insert(activity).values({
    id: newId("ac"),
    workspaceId,
    actorEmail,
    action,
    targetType: targetType ?? null,
    targetId: targetId ?? null,
    targetName: targetName ?? null,
  });
}
