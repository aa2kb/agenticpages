import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, count, eq, sql } from "drizzle-orm";

import { sites, users, workspaceMembers, workspaces } from "../../db/schema";
import { createWorkspace, getWorkspace, updateWorkspace } from "../contracts/workspace-settings";
import { badRequest, conflict } from "../helpers/errors";
import { newId, randomId } from "../helpers/ids";
import { requireRow } from "../helpers/require-row";
import { updateAddress } from "../services/subdomains";
import {
  visibleMember,
  logActivity,
  requireWsAdmin,
  resolveWorkspace,
  workspaceView,
} from "../services/workspaces";
import type { AppEnv } from "../types";

const MAX_WORKSPACES = 20;
const HEADER_LABEL_LIMIT = 34;

function registerCreateWorkspace(api: OpenAPIHono<AppEnv>): void {
  api.openapi(createWorkspace, async (c) => {
    const db = c.get("db");
    const user = c.get("user");
    const [{ n: totalCount } = { n: 0 }] = await db
      .select({ n: count() })
      .from(workspaces)
      .where(and(eq(workspaces.ownerId, user.id), eq(workspaces.personal, false)));
    if (totalCount >= MAX_WORKSPACES) {
      throw conflict("You can own up to 20 team workspaces", "too_many_workspaces");
    }
    const [wsResult] = await db
      .insert(workspaces)
      .values({
        id: newId("ws"),
        workspaceSubdomain: `ws-${randomId(16)}`,
        name: c.req.valid("json").name,
        ownerId: user.id,
        headerLabel: c.req.valid("json").name.slice(0, HEADER_LABEL_LIMIT),
      })
      .returning();
    const ws = requireRow(wsResult);
    await db.insert(workspaceMembers).values({
      id: newId("wm"),
      workspaceId: ws.id,
      userId: user.id,
      email: user.email.toLowerCase(),
      role: "owner",
      status: "active",
      joinedAt: new Date(),
    });
    await db.update(users).set({ currentWorkspaceId: ws.id }).where(eq(users.id, user.id));
    await logActivity(db, ws.id, {
      actorEmail: user.email,
      action: "created the workspace",
      targetType: "workspace",
      targetId: ws.id,
      targetName: ws.name,
    });
    return c.json(
      { workspace: workspaceView(ws, "owner", { current: true, memberCount: 1 }) },
      201,
    );
  });
}

function registerGetWorkspace(api: OpenAPIHono<AppEnv>): void {
  api.openapi(getWorkspace, async (c) => {
    const access = await resolveWorkspace(c, c.req.valid("param").ws);
    const [{ n: totalCount } = { n: 0 }] = await c
      .get("db")
      .select({ n: count() })
      .from(workspaceMembers)
      .where(and(visibleMember, eq(workspaceMembers.workspaceId, access.workspace.id)));
    return c.json(
      {
        workspace: workspaceView(access.workspace, access.role, {
          current: access.workspace.id === c.get("user").currentWorkspaceId,
          memberCount: totalCount,
        }),
      },
      200,
    );
  });
}

function registerUpdateWorkspace(api: OpenAPIHono<AppEnv>): void {
  api.openapi(updateWorkspace, async (c) => {
    const { confirmSubdomain, ...body } = c.req.valid("json");
    if (Object.keys(body).length === 0) throw badRequest("Send at least one setting to change");
    const access = await requireWsAdmin(c, c.req.valid("param").ws);
    const db = c.get("db");
    if (confirmSubdomain !== undefined && body.workspaceSubdomain === undefined) {
      throw badRequest("Include workspaceSubdomain when confirming");
    }
    const ws = await updateAddress(db, c.env, {
      current: access.workspace,
      changes: body,
      confirmSubdomain,
    });
    // Access rules changed: everyone viewing the workspace's pages on their own host signs in again.
    if (body.clientAccess !== undefined || body.domainSharing !== undefined) {
      await db
        .update(sites)
        .set({ viewerEpoch: sql`${sites.viewerEpoch} + 1` })
        .where(eq(sites.workspaceId, ws.id));
    }
    await logActivity(db, ws.id, {
      actorEmail: c.get("user").email,
      action: `changed settings (${Object.keys(body).join(", ")})`,
      targetType: "workspace",
      targetId: ws.id,
      targetName: ws.name,
    });
    return c.json(
      {
        workspace: workspaceView(ws, access.role, {
          current: ws.id === c.get("user").currentWorkspaceId,
        }),
      },
      200,
    );
  });
}

/** Create, read and update the workspace and its settings. */
export function registerWorkspaceSettings(api: OpenAPIHono<AppEnv>): void {
  registerCreateWorkspace(api);
  registerGetWorkspace(api);
  registerUpdateWorkspace(api);
}
