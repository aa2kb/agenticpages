/** Workspaces, members and the activity feed (docs/features/team-workspaces.md). */
import { z } from "@hono/zod-openapi";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import type { Context } from "hono";

import { activity, users, workspaceMembers, workspaces } from "../../db/schema";
import type { User, Workspace, WorkspaceMember } from "../../db/schema";
import { headerColor, headerLogo } from "../helpers/branding";
import type { Db } from "../helpers/db";
import { forbidden, notFound } from "../helpers/errors";
import { newId, randomId } from "../helpers/ids";
import { idParam } from "../helpers/openapi";
import { maintenance, paused } from "../helpers/read-only";
import type { AppEnv } from "../types";
import type { WsRole } from "./permissions";

export const wsParam = z.object({
  ws: idParam("ws", "current").openapi({ description: "Workspace id (ws_...) or `current`." }),
});

export const WorkspaceSchema = z
  .object({
    id: z.string().openapi({ example: "ws_a1b2c3d4e5f6g7h8" }),
    name: z.string().openapi({ example: "Acme" }),
    workspaceSubdomain: z.string().nullable(),
    subdomainChangeAllowedAt: z.iso.datetime().nullable(),
    personal: z.boolean(),
    role: z.enum(["owner", "admin", "member"]).openapi({ description: "Your role here." }),
    current: z.boolean(),
    memberCount: z.number().int().optional(),
    domain: z.string().nullable(),
    domainVerified: z.boolean(),
    domainRecord: z
      .object({ type: z.literal("TXT"), name: z.string(), value: z.string() })
      .nullable()
      .openapi({
        description: "The DNS record that proves the domain (only for owners and admins).",
      }),
    settings: z.object({
      allowJoin: z.boolean().openapi({
        description: "People with a verified work email can join without an invitation.",
      }),
      domainSharing: z.boolean().openapi({
        description: "Pages can be shared with everyone who has an email at the domain.",
      }),
      clientAccess: z.boolean().openapi({
        description:
          "People outside the workspace can be invited, and pages can be public or email-gated.",
      }),
      detailedAnalytics: z.boolean(),
      analyticsEnabled: z.boolean(),
      commentsEnabled: z.boolean(),
      commentVisibility: z.enum(["all", "own"]).openapi({
        description:
          "all: everyone who can comment sees every comment. own: people see their own comments and the owner's.",
      }),
      headerLogo,
      headerBackground: headerColor,
      headerText: headerColor,
      headerAccent: headerColor,
      headerShowName: z.boolean(),
      headerLabel: z
        .string()
        .nullable()
        .openapi({ description: "Company name in the viewer header (34 characters)." }),
      headerNotice: z
        .string()
        .nullable()
        .openapi({ description: "Short notice in the viewer header (32 characters)." }),
    }),
    createdAt: z.iso.datetime(),
  })
  .openapi("Workspace");

export const MemberSchema = z
  .object({
    id: z.string().openapi({ example: "wm_a1b2c3d4e5f6g7h8" }),
    email: z.string(),
    userId: z.string().nullable(),
    name: z.string().nullable(),
    imageUrl: z.string().nullable(),
    role: z.enum(["owner", "admin", "member"]),
    status: z.enum(["invited", "active"]),
    invitedBy: z.string().nullable(),
    joinedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
  })
  .openapi("Member");

/** Build the DNS record used to verify a workspace domain. */
export const domainRecord = (ws: Workspace) =>
  ws.domain && ws.domainToken
    ? {
        type: "TXT" as const,
        name: `_agenticpages.${ws.domain}`,
        value: `agenticpages-verification=${ws.domainToken}`,
      }
    : null;

/** Serialize workspace settings and the caller's membership. */
export function workspaceView(ws: Workspace, role: WsRole, current: boolean, memberCount?: number) {
  const admin = role === "owner" || role === "admin";
  return {
    id: ws.id,
    name: ws.name,
    workspaceSubdomain: ws.workspaceSubdomain,
    subdomainChangeAllowedAt: ws.subdomainChangeAllowedAt?.toISOString() ?? null,
    personal: ws.personal,
    role,
    current,
    ...(memberCount === undefined ? {} : { memberCount }),
    domain: ws.domain,
    domainVerified: Boolean(ws.domainVerifiedAt),
    domainRecord: admin && !ws.domainVerifiedAt ? domainRecord(ws) : null,
    settings: {
      allowJoin: ws.allowJoin,
      domainSharing: ws.domainSharing,
      clientAccess: ws.clientAccess,
      detailedAnalytics: ws.detailedAnalytics,
      analyticsEnabled: ws.analyticsEnabled,
      commentsEnabled: ws.commentsEnabled,
      commentVisibility: ws.commentVisibility,
      headerLogo: ws.headerLogo,
      headerBackground: ws.headerBackground,
      headerText: ws.headerText,
      headerAccent: ws.headerAccent,
      headerShowName: ws.headerShowName,
      headerLabel: ws.headerLabel,
      headerNotice: ws.headerNotice,
    },
    createdAt: ws.createdAt.toISOString(),
  };
}

/** Build a member name from the available profile fields. */
export const displayName = (u: Pick<User, "firstName" | "lastName"> | null | undefined) =>
  u ? [u.firstName, u.lastName].filter(Boolean).join(" ") || null : null;

/** Combine a membership with its optional account details. */
export function memberView(m: WorkspaceMember, u?: User | null) {
  return {
    id: m.id,
    email: m.email,
    userId: m.userId,
    name: displayName(u),
    imageUrl: u?.profileImageUrl ?? null,
    role: m.role,
    status: m.status,
    invitedBy: m.invitedBy,
    joinedAt: m.joinedAt?.toISOString() ?? null,
    createdAt: m.createdAt.toISOString(),
  };
}

/** The user's own workspace, made on first use. */
export async function ensurePersonalWorkspace(
  db: Db,
  user: User,
  readOnly = false,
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
    const [ws] = await tx
      .insert(workspaces)
      .values({
        id: newId("ws"),
        workspaceSubdomain: `ws-${randomId(16)}`,
        name: "Personal",
        ownerId: user.id,
        personal: true,
      })
      .returning();
    await tx.insert(workspaceMembers).values({
      id: newId("wm"),
      workspaceId: ws!.id,
      userId: user.id,
      email: user.email.toLowerCase(),
      role: "owner",
      status: "active",
      joinedAt: new Date(),
    });
    if (!user.currentWorkspaceId) {
      await tx.update(users).set({ currentWorkspaceId: ws!.id }).where(eq(users.id, user.id));
    }
    return ws!;
  });
}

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
  for (const r of rows) {
    await logActivity(
      db,
      r.workspaceId,
      user.email,
      "joined the workspace",
      "member",
      user.id,
      user.email,
    );
  }
  return rows.length;
}

/** Sets up a signed-in user: their own workspace and any invitations waiting for them. */
export async function onSignIn(db: Db, user: User): Promise<void> {
  await ensurePersonalWorkspace(db, user);
  await acceptInvitations(db, user);
}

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
    id = user.currentWorkspaceId ?? (await ensurePersonalWorkspace(db, user, paused(c.env))).id;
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
      const ws = await ensurePersonalWorkspace(db, user, paused(c.env));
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

/** Resolve a workspace and enforce administrator access. */
export async function requireWsAdmin(c: Context<AppEnv>, ref: string): Promise<WsAccess> {
  const access = await resolveWorkspace(c, ref);
  if (!access.admin) throw forbidden("Only workspace owners and admins can do this");
  return access;
}

/** Add a workspace activity entry for the affected resource. */
export async function logActivity(
  db: Db,
  workspaceId: string | null | undefined,
  actorEmail: string,
  action: string,
  targetType?: string,
  targetId?: string,
  targetName?: string,
) {
  if (!workspaceId) return;
  await db.insert(activity).values({
    id: newId("ac"),
    workspaceId,
    actorEmail,
    action,
    targetType: targetType ?? null,
    targetId: targetId ?? null,
    targetName: targetName ?? null,
  });
}

// Keep invitations, hide former identities, and leave historical membership rows intact.
export const visibleMember = sql`NOT EXISTS (SELECT 1 FROM users AS former
  WHERE former.id = ${workspaceMembers.userId} AND former.deleted_at IS NOT NULL)`;

/** List visible workspace members and their account details in creation order. */
export async function membersOf(db: Db, workspaceId: string) {
  return db
    .select({ member: workspaceMembers, user: users })
    .from(workspaceMembers)
    .leftJoin(users, eq(users.id, workspaceMembers.userId))
    .where(and(visibleMember, eq(workspaceMembers.workspaceId, workspaceId)))
    .orderBy(asc(workspaceMembers.createdAt));
}
