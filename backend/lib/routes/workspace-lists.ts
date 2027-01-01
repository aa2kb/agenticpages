import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, count, desc, eq, inArray } from "drizzle-orm";

import { workspaceMembers, workspaces } from "../../db/schema";
import { listWorkspaces, joinable } from "../contracts/workspace-settings";
import { paused } from "../helpers/read-only";
import { emailDomain } from "../services/permissions";
import { visibleMember, ensurePersonalWorkspace, workspaceView } from "../services/workspaces";
import type { AppEnv } from "../types";
import { PUBLIC_MAIL } from "./workspace-mail";

function registerListWorkspaces(api: OpenAPIHono<AppEnv>): void {
  api.openapi(listWorkspaces, async (c) => {
    const db = c.get("db");
    const user = c.get("user");
    if (!paused(c.env)) await ensurePersonalWorkspace(db, user);
    const rows = await db
      .select({ workspace: workspaces, member: workspaceMembers })
      .from(workspaceMembers)
      .innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId))
      .where(and(eq(workspaceMembers.userId, user.id), eq(workspaceMembers.status, "active")))
      .orderBy(desc(workspaces.personal), workspaces.name);
    const counts =
      rows.length > 0
        ? await db
            .select({ id: workspaceMembers.workspaceId, n: count() })
            .from(workspaceMembers)
            .where(
              and(
                visibleMember,
                inArray(
                  workspaceMembers.workspaceId,
                  rows.map((r) => r.workspace.id),
                ),
              ),
            )
            .groupBy(workspaceMembers.workspaceId)
        : [];
    const memberCounts = new Map(counts.map((r) => [r.id, r.n]));
    const current = user.currentWorkspaceId ?? rows.find((r) => r.workspace.personal)?.workspace.id;
    return c.json(
      {
        workspaces: rows.map((row) =>
          workspaceView(row.workspace, row.member.role, {
            current: row.workspace.id === current,
            memberCount: memberCounts.get(row.workspace.id) ?? 1,
          }),
        ),
      },
      200,
    );
  });
}

function registerJoinable(api: OpenAPIHono<AppEnv>): void {
  api.openapi(joinable, async (c) => {
    const user = c.get("user");
    const domain = emailDomain(user.email);
    if (!domain || PUBLIC_MAIL.has(domain)) return c.json({ workspaces: [] }, 200);
    const db = c.get("db");
    const rows = await db
      .select()
      .from(workspaces)
      .where(and(eq(workspaces.domain, domain), eq(workspaces.allowJoin, true)));
    const out = [];
    for (const ws of rows.filter((w) => w.domainVerifiedAt)) {
      const [mine] = await db
        .select({ id: workspaceMembers.id, status: workspaceMembers.status })
        .from(workspaceMembers)
        .where(
          and(
            eq(workspaceMembers.workspaceId, ws.id),
            eq(workspaceMembers.email, user.email.toLowerCase()),
          ),
        )
        .limit(1);
      if (mine?.status === "active") continue;
      const [{ n: totalCount } = { n: 0 }] = await db
        .select({ n: count() })
        .from(workspaceMembers)
        .where(
          and(
            visibleMember,
            eq(workspaceMembers.workspaceId, ws.id),
            eq(workspaceMembers.status, "active"),
          ),
        );
      out.push({ id: ws.id, name: ws.name, domain, memberCount: totalCount });
    }
    return c.json({ workspaces: out }, 200);
  });
}

/** List memberships and workspaces open to the caller’s verified domain. */
export function registerWorkspaceLists(api: OpenAPIHono<AppEnv>): void {
  registerListWorkspaces(api);
  registerJoinable(api);
}
