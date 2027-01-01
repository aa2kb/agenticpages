/** Workspaces, members and the activity feed (docs/features/team-workspaces.md). */
import { and, eq, isNull } from "drizzle-orm";

import type { User } from "../../db/schema";
import { workspaceMembers } from "../../db/schema";
import type { Db } from "../helpers/db";
import { logActivity } from "./log-activity";

/** Turns invitations to the user's email into memberships. Called on every sign-in. */
export async function acceptInvitations(db: Db, user: User): Promise<number> {
  const rows = await db
    .update(workspaceMembers)
    .set({ userId: user.id, status: "active", joinedAt: new Date() })
    .where(
      and(
        eq(workspaceMembers.email, user.email.toLowerCase()),
        eq(workspaceMembers.status, "invited"),
        isNull(workspaceMembers.userId),
      ),
    )
    .returning({ workspaceId: workspaceMembers.workspaceId });
  for (const row of rows) {
    await logActivity(db, row.workspaceId, {
      actorEmail: user.email,
      action: "joined the workspace",
      targetType: "member",
      targetId: user.id,
      targetName: user.email,
    });
  }
  return rows.length;
}
