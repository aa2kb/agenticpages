import { sql } from "drizzle-orm";

import { rows as selectRows } from "../helpers/db";
import type { Db } from "../helpers/db";
import { requireRow } from "../helpers/require-row";
import { folderRole } from "./folder-role";
import type { AccessCtx } from "./page-roles";

/** What sharing depends on, without any right the caller only has as a workspace administrator. */
export type SharedScope = {
  readonly userId: string;
  /** Folders the caller owns or is a member of, with those inside them. */
  readonly opened: readonly string[];
  /** Folders that somebody else can open by owning them or by membership. */
  readonly openToOthers: readonly string[];
  /** Pages the caller is invited to. */
  readonly invited: readonly string[];
};

function isInside(ctx: AccessCtx, id: string, wanted: ReadonlySet<string>): boolean {
  if (wanted.has(id)) return true;
  const parent = ctx.folderParents.get(id);
  return parent ? isInside(ctx, parent, wanted) : false;
}

/** Load the facts behind the sharing views, with one query. */
export async function sharedScope(db: Db, ctx: AccessCtx): Promise<SharedScope> {
  const userId = requireRow(ctx.userId);
  const others = await selectRows<{ id: string }>(
    db,
    sql`SELECT f.id FROM folders f WHERE f.workspace_id = ${requireRow(ctx.workspace).id} AND f.personal = 0
      AND EXISTS (SELECT 1 FROM workspace_members wm JOIN users u ON u.id = wm.user_id AND u.deleted_at IS NULL
        WHERE wm.workspace_id = f.workspace_id AND wm.status = 'active' AND wm.user_id <> ${userId}
          AND (wm.user_id = f.owner_id OR EXISTS
            (SELECT 1 FROM folder_members fm WHERE fm.folder_id = f.id AND fm.user_id = wm.user_id)))`,
  );
  const direct = new Set(others.map(({ id }) => id));
  const ids = [...ctx.folderParents.keys()];
  return {
    userId,
    opened: ids.filter((id) => folderRole(ctx, id) !== "none"),
    openToOthers: ids.filter((id) => isInside(ctx, id, direct)),
    invited: [...ctx.shareRoles.keys()],
  };
}
