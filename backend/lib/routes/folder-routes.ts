import type { OpenAPIHono } from "@hono/zod-openapi";
import { count, eq, inArray } from "drizzle-orm";
import type { Context } from "hono";

import { folders, sites } from "../../db/schema";
import type { Folder } from "../../db/schema";
import type { FolderSchema } from "../contracts/directory";
import { createFolder, getFolder, updateFolder, deleteFolder } from "../contracts/folders";
import { badRequest, conflict, forbidden, notFound } from "../helpers/errors";
import { newId } from "../helpers/ids";
import type { z } from "../helpers/openapi";
import { requireRow } from "../helpers/require-row";
import { checkDriveName } from "../services/drives";
import { openFolderId } from "../services/permissions";
import type { AccessCtx } from "../services/permissions";
import { logActivity, resolveWorkspace } from "../services/workspaces";
import type { WsAccess } from "../services/workspaces";
import type { AppEnv } from "../types";
import { accessFor } from "./access-for";
import { breadcrumbs } from "./breadcrumbs";
import { folderItems } from "./folder-items";
import { folderMemberRows } from "./folder-member-rows";
import { folderReader } from "./folder-reader";
import { loadFolder } from "./load-folder";

const MAX_FOLDERS = 2000;
async function firstFolder(
  c: Context<AppEnv>,
  ctx: AccessCtx,
  row: Folder,
): Promise<z.infer<typeof FolderSchema>> {
  const [item] = await folderItems(c, ctx, [row]);
  return requireRow(item);
}
async function resolveParent(
  c: Context<AppEnv>,
  ws: WsAccess,
  body: { parentId?: string | null | undefined; kind: string },
): Promise<{ parentId: string | null; personal: boolean }> {
  let personal = false;
  let parentId: string | null = null;
  if (body.parentId) {
    if (body.kind === "drive") throw badRequest("A drive sits at the top level", "drive_at_top");
    const parent = await loadFolder(c, body.parentId, "edit");
    if (parent.folder.workspaceId !== ws.workspace.id) throw notFound("No such folder");
    if (parent.folder.kind !== "drive") {
      throw badRequest("Folders can be made inside drives only", "nested_folder");
    }
    parentId = parent.folder.id;
    personal = parent.folder.personal;
  }

  return { parentId, personal };
}
function registerCreateFolder(api: OpenAPIHono<AppEnv>): void {
  api.openapi(createFolder, async (c) => {
    const ws = await resolveWorkspace(c, c.req.valid("param").ws);
    const body = c.req.valid("json");
    const db = c.get("db");
    const user = c.get("user");
    checkDriveName(body.name);
    const { parentId, personal } = await resolveParent(c, ws, body);
    const [{ n: totalCount } = { n: 0 }] = await db
      .select({ n: count() })
      .from(folders)
      .where(eq(folders.workspaceId, ws.workspace.id));
    if (totalCount >= MAX_FOLDERS) {
      throw conflict("A workspace can have up to 2,000 folders", "too_many_folders");
    }
    const [folderRowResult] = await db
      .insert(folders)
      .values({
        id: body.kind === "drive" ? `dr_${newId("fd")}` : newId("fd"),
        workspaceId: ws.workspace.id,
        parentId,
        personal,
        name: body.name,
        kind: body.kind,
        ownerId: user.id,
      })
      .returning();
    const folderRow = requireRow(folderRowResult);
    if (!personal) {
      await logActivity(db, ws.workspace.id, {
        actorEmail: user.email,
        action: `created a ${body.kind}`,
        targetType: body.kind,
        targetId: folderRow.id,
        targetName: folderRow.name,
      });
    }
    const ctx = await accessFor(c, ws);
    return c.json({ folder: await firstFolder(c, ctx, folderRow) }, 201);
  });
}

function registerGetFolder(api: OpenAPIHono<AppEnv>): void {
  api.openapi(getFolder, async (c) => {
    const { folder, ctx, role } = await loadFolder(c, c.req.valid("param").id, "view");
    const reader = folderReader({ who: c.get("user"), wsRole: ctx.wsRole }, role);
    const db = c.get("db");
    const parentId = openFolderId(ctx, folder.parentId);
    const parents = parentId ? await db.select().from(folders).where(eq(folders.id, parentId)) : [];
    return c.json(
      {
        folder: await firstFolder(c, ctx, folder),
        members: await folderMemberRows(db, folder.id, reader),
        breadcrumb: breadcrumbs(folder, parents),
      },
      200,
    );
  });
}

function registerUpdateFolder(api: OpenAPIHono<AppEnv>): void {
  api.openapi(updateFolder, async (c) => {
    const { folder, ctx } = await loadFolder(c, c.req.valid("param").id, "edit");
    if (folder.personal && folder.kind === "drive") {
      throw conflict("Personal Drive cannot be renamed", "personal_drive");
    }
    checkDriveName(c.req.valid("json").name);
    const [folderRowResult] = await c
      .get("db")
      .update(folders)
      .set({ name: c.req.valid("json").name })
      .where(eq(folders.id, folder.id))
      .returning();
    const folderRow = requireRow(folderRowResult);
    return c.json({ folder: await firstFolder(c, ctx, folderRow) }, 200);
  });
}

function registerDeleteFolder(api: OpenAPIHono<AppEnv>): void {
  api.openapi(deleteFolder, async (c) => {
    const id = c.req.valid("param").id;
    const { folder, role } = await loadFolder(c, id, "edit");
    if (folder.personal && folder.kind === "drive") {
      throw conflict("Personal Drive cannot be deleted", "personal_drive");
    }
    // Top-level folders and drives: owner or workspace admin. Folders inside a drive: the drive's editors.
    if (!folder.parentId && role !== "manage") {
      throw forbidden("Only the owner and workspace admins can delete this");
    }
    const db = c.get("db");
    const children = await db
      .select({ id: folders.id })
      .from(folders)
      .where(eq(folders.parentId, folder.id));
    const ids = [folder.id, ...children.map((f) => f.id)];
    // Pages are never lost: they move up to the drive (for a folder in a drive) or the top level.
    await db.update(sites).set({ folderId: folder.parentId }).where(inArray(sites.folderId, ids));
    await db.delete(folders).where(inArray(folders.id, ids));
    if (!folder.personal) {
      await logActivity(db, folder.workspaceId, {
        actorEmail: c.get("user").email,
        action: `deleted a ${folder.kind}`,
        targetType: folder.kind,
        targetId: folder.id,
        targetName: folder.name,
      });
    }
    return c.json({ ok: true as const }, 200);
  });
}

/** Register folder creation, retrieval, changes and deletion. */
export function registerFolders(api: OpenAPIHono<AppEnv>): void {
  registerCreateFolder(api);
  registerGetFolder(api);
  registerUpdateFolder(api);
  registerDeleteFolder(api);
}
