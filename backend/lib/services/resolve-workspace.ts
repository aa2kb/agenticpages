/** Workspaces, members and the activity feed (docs/features/team-workspaces.md). */
import { and, eq } from "drizzle-orm";
import type { Context } from "hono";

import type { Workspace, WorkspaceMember } from "../../db/schema";
import { users, workspaceMembers, workspaces } from "../../db/schema";
import { notFound } from "../helpers/errors";
import { paused } from "../helpers/read-only";
import type { AppEnv } from "../types";
import type { WsRole } from "./permissions";
import { ensurePersonalWorkspace } from "./personal-workspace";

export type WsAccess = {
  workspace: Workspace;
  member: WorkspaceMember;
  role: WsRole;
  admin: boolean;
};

/** The workspace named in the path (`current` or an id) when the caller is an active member. Others get 404. */
export async function resolveWorkspace(c: Context<AppEnv>, ref: string): Promise<WsAccess> {
  const db = c.get("db");
  const user = c.get("user");
  let id = ref;
  if (ref === "current") {
    if (user.currentWorkspaceId === null) {
      const personal = await ensurePersonalWorkspace(db, user, { readOnly: paused(c.env) });
      id = personal.id;
    } else {
      id = user.currentWorkspaceId;
    }
  }
  const [row] = await db
    .select({ workspace: workspaces, member: workspaceMembers })
    .from(workspaces)
    .innerJoin(
      workspaceMembers,
      and(
        eq(workspaceMembers.workspaceId, workspaces.id),
        eq(workspaceMembers.userId, user.id),
        eq(workspaceMembers.status, "active"),
      ),
    )
    .where(eq(workspaces.id, id))
    .limit(1);
  if (!row) {
    // A stale current workspace (left or removed) falls back to the personal one.
    if (ref === "current") {
      const ws = await ensurePersonalWorkspace(db, user, { readOnly: paused(c.env) });
      if (!paused(c.env)) {
        await db.update(users).set({ currentWorkspaceId: ws.id }).where(eq(users.id, user.id));
      }
      user.currentWorkspaceId = ws.id;
      return resolveWorkspace(c, ws.id);
    }
    throw notFound("No such workspace");
  }
  const role = row.member.role;
  return {
    workspace: row.workspace,
    member: row.member,
    role,
    admin: role === "owner" || role === "admin",
  };
}
