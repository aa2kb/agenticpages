/** Workspaces, members and the activity feed (docs/features/team-workspaces.md). */
import { and, eq } from "drizzle-orm";

import type { User, Workspace } from "../../db/schema";
import { users, workspaceMembers, workspaces } from "../../db/schema";
import type { Db } from "../helpers/db";
import { newId, randomId } from "../helpers/ids";
import { maintenance } from "../helpers/read-only";
import { requireRow } from "../helpers/require-row";

/** The user's own workspace, made on first use. */
export async function ensurePersonalWorkspace(
  db: Db,
  user: User,
  { readOnly = false }: { readOnly?: boolean } = {},
): Promise<Workspace> {
  const [found] = await db
    .select()
    .from(workspaces)
    .where(and(eq(workspaces.ownerId, user.id), eq(workspaces.personal, true)))
    .limit(1);
  if (found) return found;
  if (readOnly) throw maintenance();
  return db.transaction(async (tx) => {
    // Different requests can reach first-use provisioning simultaneously.
    await tx.select({ id: users.id }).from(users).where(eq(users.id, user.id)).for("update");
    const [existing] = await tx
      .select()
      .from(workspaces)
      .where(and(eq(workspaces.ownerId, user.id), eq(workspaces.personal, true)))
      .limit(1);
    if (existing) return existing;
    const [wsResult] = await tx
      .insert(workspaces)
      .values({
        id: newId("ws"),
        workspaceSubdomain: `ws-${randomId(16)}`,
        name: "Personal",
        ownerId: user.id,
        personal: true,
      })
      .returning();
    const ws = requireRow(wsResult);
    await tx.insert(workspaceMembers).values({
      id: newId("wm"),
      workspaceId: ws.id,
      userId: user.id,
      email: user.email.toLowerCase(),
      role: "owner",
      status: "active",
      joinedAt: new Date(),
    });
    if (!user.currentWorkspaceId) {
      await tx.update(users).set({ currentWorkspaceId: ws.id }).where(eq(users.id, user.id));
    }
    return ws;
  });
}
