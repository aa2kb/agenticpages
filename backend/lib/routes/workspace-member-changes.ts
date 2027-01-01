import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, eq } from "drizzle-orm";

import { users, workspaceMembers } from "../../db/schema";
import { updateMember, removeMember } from "../contracts/workspace-members";
import { badRequest, notFound } from "../helpers/errors";
import { requireRow } from "../helpers/require-row";
import { visibleMember, logActivity, memberView, requireWsAdmin } from "../services/workspaces";
import type { AppEnv } from "../types";

function registerUpdateMember(api: OpenAPIHono<AppEnv>): void {
  api.openapi(updateMember, async (c) => {
    const { ws: ref, memberId } = c.req.valid("param");
    const access = await requireWsAdmin(c, ref);
    const db = c.get("db");
    const [memberRow] = await db
      .select()
      .from(workspaceMembers)
      .where(
        and(
          visibleMember,
          eq(workspaceMembers.id, memberId),
          eq(workspaceMembers.workspaceId, access.workspace.id),
        ),
      )
      .limit(1);
    if (!memberRow) throw notFound("No such member");
    if (memberRow.role === "owner") {
      throw badRequest("The owner's role can't be changed", "owner_role");
    }
    const { role } = c.req.valid("json");
    const [rowResult] = await db
      .update(workspaceMembers)
      .set({ role })
      .where(eq(workspaceMembers.id, memberRow.id))
      .returning();
    const row = requireRow(rowResult);
    const [account] = memberRow.userId
      ? await db.select().from(users).where(eq(users.id, memberRow.userId)).limit(1)
      : [];
    await logActivity(db, access.workspace.id, {
      actorEmail: c.get("user").email,
      action: `made ${memberRow.email} ${role === "admin" ? "an admin" : "a member"}`,
      targetType: "member",
      targetId: memberRow.id,
      targetName: memberRow.email,
    });
    return c.json({ member: memberView(row, account) }, 200);
  });
}

function registerRemoveMember(api: OpenAPIHono<AppEnv>): void {
  api.openapi(removeMember, async (c) => {
    const { ws: ref, memberId } = c.req.valid("param");
    const access = await requireWsAdmin(c, ref);
    const db = c.get("db");
    const [memberRow] = await db
      .select()
      .from(workspaceMembers)
      .where(
        and(
          visibleMember,
          eq(workspaceMembers.id, memberId),
          eq(workspaceMembers.workspaceId, access.workspace.id),
        ),
      )
      .limit(1);
    if (!memberRow) throw notFound("No such member");
    if (memberRow.role === "owner") throw badRequest("The owner can't be removed", "owner_role");
    await db.delete(workspaceMembers).where(eq(workspaceMembers.id, memberRow.id));
    if (memberRow.userId) {
      await db
        .update(users)
        .set({ currentWorkspaceId: null })
        .where(
          and(eq(users.id, memberRow.userId), eq(users.currentWorkspaceId, access.workspace.id)),
        );
    }
    await logActivity(db, access.workspace.id, {
      actorEmail: c.get("user").email,
      action:
        memberRow.status === "invited"
          ? `cancelled the invitation for ${memberRow.email}`
          : `removed ${memberRow.email}`,
      targetType: "member",
      targetId: memberRow.id,
      targetName: memberRow.email,
    });
    return c.json({ ok: true as const }, 200);
  });
}

/** Update a member’s role or revoke membership. */
export function registerWorkspaceMemberChanges(api: OpenAPIHono<AppEnv>): void {
  registerUpdateMember(api);
  registerRemoveMember(api);
}
