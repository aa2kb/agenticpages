import { eq } from "drizzle-orm";
import type { Context } from "hono";

import { folders } from "../../db/schema";
import type { Folder } from "../../db/schema";
import { forbidden, notFound } from "../helpers/errors";
import { atLeast } from "../services/permissions";
import type { AccessCtx, PageRole } from "../services/permissions";
import { resolveWorkspace } from "../services/workspaces";
import type { WsAccess } from "../services/workspaces";
import type { AppEnv } from "../types";
import { accessFor } from "./access-for";
import { roleOnFolder } from "./role-on-folder";

/** Resolve the workspace folder and require the requested role. */

export async function loadFolder(
  c: Context<AppEnv>,
  id: string,
  min: PageRole,
): Promise<{ folder: Folder; ws: WsAccess; ctx: AccessCtx; role: PageRole }> {
  const db = c.get("db");
  const [folderRow] = await db.select().from(folders).where(eq(folders.id, id)).limit(1);
  if (!folderRow) throw notFound("No such folder");
  const ws = await resolveWorkspace(c, folderRow.workspaceId).catch(() => {
    throw notFound("No such folder");
  });
  const ctx = await accessFor(c, ws);
  const role = roleOnFolder(ctx, folderRow);
  if (role === "none") throw notFound("No such folder");
  if (id.startsWith("dr_") && min === "edit" && role !== "manage") {
    throw forbidden("Only managers can change a drive");
  }
  if (!atLeast(role, min)) {
    throw forbidden(
      min === "manage"
        ? "Only the folder's owner and workspace admins can do this"
        : "You can only view this folder",
    );
  }
  return { folder: folderRow, ws, ctx, role };
}
