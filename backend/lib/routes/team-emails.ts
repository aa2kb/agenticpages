import { and, eq } from "drizzle-orm";

import { users, workspaceMembers } from "../../db/schema";
import type { WorkspaceMember, User } from "../../db/schema";
import type { Db } from "../helpers/db";
import { visibleMember } from "../services/workspaces";

/** Load visible team identities and their associated accounts. */

export async function teamEmails(
  db: Db,
  workspaceId: string,
): Promise<{ member: WorkspaceMember; user: User | null }[]> {
  const rows = await db
    .select({ member: workspaceMembers, user: users })
    .from(workspaceMembers)
    .leftJoin(users, eq(users.id, workspaceMembers.userId))
    .where(and(visibleMember, eq(workspaceMembers.workspaceId, workspaceId)));
  return rows;
}
