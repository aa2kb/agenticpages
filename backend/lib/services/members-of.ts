/** Workspaces, members and the activity feed (docs/features/team-workspaces.md). */
import { and, asc, eq, sql } from "drizzle-orm";

import type { User, WorkspaceMember } from "../../db/schema";
import { users, workspaceMembers } from "../../db/schema";
import type { Db } from "../helpers/db";

// Keep invitations, hide former identities, and leave historical membership rows intact.
export const visibleMember = sql`NOT EXISTS (SELECT 1 FROM users AS former
  WHERE former.id = ${workspaceMembers.userId} AND former.deleted_at IS NOT NULL)`;

/** List visible workspace members and their account details in creation order. */
export async function membersOf(
  db: Db,
  workspaceId: string,
): Promise<{ member: WorkspaceMember; user: User | null }[]> {
  return db
    .select({ member: workspaceMembers, user: users })
    .from(workspaceMembers)
    .leftJoin(users, eq(users.id, workspaceMembers.userId))
    .where(and(visibleMember, eq(workspaceMembers.workspaceId, workspaceId)))
    .orderBy(asc(workspaceMembers.createdAt));
}
