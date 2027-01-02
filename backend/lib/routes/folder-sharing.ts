import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, eq, sql } from "drizzle-orm";

import { folderMembers, sites, workspaceMembers } from "../../db/schema";
import type { Folder } from "../../db/schema";
import {
  addFolderMember,
  updateFolderMember,
  removeFolderMember,
} from "../contracts/folder-members";
import type { Db } from "../helpers/db";
import { badRequest, conflict, notFound } from "../helpers/errors";
import { newId } from "../helpers/ids";
import { requireRow } from "../helpers/require-row";
import { visibleMember, logActivity } from "../services/workspaces";
import type { AppEnv } from "../types";
import { folderMemberRows } from "./folder-member-rows";
import { folderReader } from "./folder-reader";
import { loadFolder } from "./load-folder";

function requireShareable(folderRow: Folder): void {
  if (folderRow.personal) {
    throw conflict("Personal Drive and its folders cannot be shared", "personal_drive");
  }
}

async function eligibleUser(db: Db, folder: Folder, email: string): Promise<string> {
  const [membership] = await db
    .select({ userId: workspaceMembers.userId })
    .from(workspaceMembers)
    .where(
      and(
        visibleMember,
        eq(workspaceMembers.workspaceId, folder.workspaceId),
        eq(workspaceMembers.email, email),
        eq(workspaceMembers.status, "active"),
      ),
    )
    .limit(1);
  if (!membership?.userId) {
    throw badRequest(
      `${email} isn't a member of this workspace. Invite them to the workspace first, or share single pages with them.`,
      "not_a_member",
    );
  }
  if (membership.userId === folder.ownerId) {
    throw conflict(`${email} owns this ${folder.kind}`, "already_member");
  }
  const [dup] = await db
    .select({ id: folderMembers.id })
    .from(folderMembers)
    .where(and(eq(folderMembers.folderId, folder.id), eq(folderMembers.userId, membership.userId)))
    .limit(1);
  if (dup) throw conflict(`${email} already has access`, "already_member");

  return membership.userId;
}
function registerAddFolderMember(api: OpenAPIHono<AppEnv>): void {
  api.openapi(addFolderMember, async (c) => {
    const { folder, ctx, role: own } = await loadFolder(c, c.req.valid("param").id, "edit");
    requireShareable(folder);
    const { email, role } = c.req.valid("json");
    const db = c.get("db");
    const userId = await eligibleUser(db, folder, email);
    const [rowResult] = await db
      .insert(folderMembers)
      .values({
        id: newId("fm"),
        folderId: folder.id,
        userId,
        role,
        addedBy: c.get("user").email,
      })
      .returning();
    const row = requireRow(rowResult);
    await logActivity(db, folder.workspaceId, {
      actorEmail: c.get("user").email,
      action: `shared a ${folder.kind} with ${email} (${role})`,
      targetType: folder.kind,
      targetId: folder.id,
      targetName: folder.name,
    });
    const reader = folderReader({ who: c.get("user"), wsRole: ctx.wsRole }, own);
    const members = await folderMemberRows(db, folder.id, reader);
    return c.json({ member: requireRow(members.find((x) => x.id === row.id)) }, 201);
  });
}

function registerUpdateFolderMember(api: OpenAPIHono<AppEnv>): void {
  api.openapi(updateFolderMember, async (c) => {
    const { id, memberId } = c.req.valid("param");
    const { folder, ctx, role } = await loadFolder(c, id, "edit");
    const db = c.get("db");
    requireShareable(folder);
    const updated = await db
      .update(folderMembers)
      .set({ role: c.req.valid("json").role })
      .where(and(eq(folderMembers.id, memberId), eq(folderMembers.folderId, folder.id)))
      .returning();
    if (updated.length === 0) throw notFound("No such member");
    const reader = folderReader({ who: c.get("user"), wsRole: ctx.wsRole }, role);
    const members = await folderMemberRows(db, folder.id, reader);
    return c.json(
      {
        member: requireRow(members.find((x) => x.id === memberId)),
      },
      200,
    );
  });
}

function registerRemoveFolderMember(api: OpenAPIHono<AppEnv>): void {
  api.openapi(removeFolderMember, async (c) => {
    const { id, memberId } = c.req.valid("param");
    const { folder } = await loadFolder(c, id, "edit");
    const db = c.get("db");
    requireShareable(folder);
    const removed = await db
      .delete(folderMembers)
      .where(and(eq(folderMembers.id, memberId), eq(folderMembers.folderId, folder.id)))
      .returning({ id: folderMembers.id });
    if (removed.length === 0) throw notFound("No such member");
    await db
      .update(sites)
      .set({ viewerEpoch: sql`${sites.viewerEpoch} + 1` })
      .where(eq(sites.folderId, folder.id));
    return c.json({ ok: true as const }, 200);
  });
}

/** Register changes to folder membership. */
export function registerFolderSharing(api: OpenAPIHono<AppEnv>): void {
  registerAddFolderMember(api);
  registerUpdateFolderMember(api);
  registerRemoveFolderMember(api);
}
