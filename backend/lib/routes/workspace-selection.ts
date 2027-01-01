import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, count, eq } from "drizzle-orm";

import { sites, users, workspaces } from "../../db/schema";
import { deleteWorkspace, switchWorkspace } from "../contracts/workspace-access";
import { badRequest, conflict, forbidden } from "../helpers/errors";
import { ensurePersonalWorkspace, resolveWorkspace, workspaceView } from "../services/workspaces";
import type { AppEnv } from "../types";

function registerDeleteWorkspace(api: OpenAPIHono<AppEnv>): void {
  api.openapi(deleteWorkspace, async (c) => {
    const access = await resolveWorkspace(c, c.req.valid("param").ws);
    if (access.role !== "owner") throw forbidden("Only the owner can delete a workspace");
    if (access.workspace.personal) {
      throw badRequest("Your personal workspace can't be deleted", "personal_workspace");
    }
    const db = c.get("db");
    const [{ n: totalCount } = { n: 0 }] = await db
      .select({ n: count() })
      .from(sites)
      .where(and(eq(sites.workspaceId, access.workspace.id), eq(sites.status, "active")));
    if (totalCount > 0) {
      throw conflict(
        `The workspace still has ${totalCount} page${totalCount === 1 ? "" : "s"}. Delete them first.`,
        "workspace_not_empty",
      );
    }
    await db.delete(workspaces).where(eq(workspaces.id, access.workspace.id));
    const user = c.get("user");
    if (user.currentWorkspaceId === access.workspace.id) {
      const personal = await ensurePersonalWorkspace(db, user);
      await db.update(users).set({ currentWorkspaceId: personal.id }).where(eq(users.id, user.id));
    }
    return c.json({ ok: true as const }, 200);
  });
}

function registerSwitchWorkspace(api: OpenAPIHono<AppEnv>): void {
  api.openapi(switchWorkspace, async (c) => {
    const access = await resolveWorkspace(c, c.req.valid("param").ws);
    await c
      .get("db")
      .update(users)
      .set({ currentWorkspaceId: access.workspace.id })
      .where(eq(users.id, c.get("user").id));
    return c.json(
      { workspace: workspaceView(access.workspace, access.role, { current: true }) },
      200,
    );
  });
}

/** Delete a workspace or change the active one. */
export function registerWorkspaceSelection(api: OpenAPIHono<AppEnv>): void {
  registerDeleteWorkspace(api);
  registerSwitchWorkspace(api);
}
