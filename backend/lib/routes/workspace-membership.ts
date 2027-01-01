import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, eq } from "drizzle-orm";

import { users, workspaceMembers, workspaces } from "../../db/schema";
import type { Workspace } from "../../db/schema";
import { joinWorkspace, leaveWorkspace } from "../contracts/workspace-access";
import { badRequest, conflict, notFound } from "../helpers/errors";
import { newId } from "../helpers/ids";
import { emailDomain } from "../services/permissions";
import {
  ensurePersonalWorkspace,
  logActivity,
  resolveWorkspace,
  workspaceView,
} from "../services/workspaces";
import type { AppEnv } from "../types";

function requireJoinable(ws: Workspace | undefined, domain: string | null): Workspace {
  if (!ws || !ws.allowJoin || !ws.domainVerifiedAt || !domain || ws.domain !== domain) {
    throw notFound("No such workspace to join");
  }
  return ws;
}

function registerJoinWorkspace(api: OpenAPIHono<AppEnv>): void {
  api.openapi(joinWorkspace, async (c) => {
    const db = c.get("db");
    const user = c.get("user");
    const [ws] = await db
      .select()
      .from(workspaces)
      .where(eq(workspaces.id, c.req.valid("param").ws))
      .limit(1);
    const domain = emailDomain(user.email);

    const workspace = requireJoinable(ws, domain);
    const email = user.email.toLowerCase();
    const [existing] = await db
      .select()
      .from(workspaceMembers)
      .where(and(eq(workspaceMembers.workspaceId, workspace.id), eq(workspaceMembers.email, email)))
      .limit(1);
    if (existing?.userId && existing.userId !== user.id) {
      throw conflict("Ask a workspace admin for a new invitation", "membership_changed");
    }
    if (existing) {
      await db
        .update(workspaceMembers)
        .set({ userId: user.id, status: "active", joinedAt: existing.joinedAt ?? new Date() })
        .where(eq(workspaceMembers.id, existing.id));
    } else {
      await db.insert(workspaceMembers).values({
        id: newId("wm"),
        workspaceId: workspace.id,
        userId: user.id,
        email,
        role: "member",
        status: "active",
        joinedAt: new Date(),
      });
    }
    await db.update(users).set({ currentWorkspaceId: workspace.id }).where(eq(users.id, user.id));
    await logActivity(db, workspace.id, {
      actorEmail: user.email,
      action: "joined with their work email",
      targetType: "member",
      targetId: user.id,
      targetName: user.email,
    });
    return c.json(
      { workspace: workspaceView(workspace, existing?.role ?? "member", { current: true }) },
      200,
    );
  });
}

function registerLeaveWorkspace(api: OpenAPIHono<AppEnv>): void {
  api.openapi(leaveWorkspace, async (c) => {
    const access = await resolveWorkspace(c, c.req.valid("param").ws);
    if (access.role === "owner") {
      throw badRequest(
        "The owner can't leave. Delete the workspace instead.",
        "owner_cannot_leave",
      );
    }
    const db = c.get("db");
    const user = c.get("user");
    await db.delete(workspaceMembers).where(eq(workspaceMembers.id, access.member.id));
    if (user.currentWorkspaceId === access.workspace.id) {
      const personal = await ensurePersonalWorkspace(db, user);
      await db.update(users).set({ currentWorkspaceId: personal.id }).where(eq(users.id, user.id));
    }
    await logActivity(db, access.workspace.id, {
      actorEmail: user.email,
      action: "left the workspace",
      targetType: "member",
      targetId: user.id,
      targetName: user.email,
    });
    return c.json({ ok: true as const }, 200);
  });
}

/** Join a verified domain workspace or leave a membership. */
export function registerWorkspaceMembership(api: OpenAPIHono<AppEnv>): void {
  registerJoinWorkspace(api);
  registerLeaveWorkspace(api);
}
