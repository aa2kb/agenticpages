import { z } from "@hono/zod-openapi";
import { sql } from "drizzle-orm";

import { rows as selectRows } from "../helpers/db";
import type { Db } from "../helpers/db";
import { distinct } from "../helpers/distinct";
import { orNull } from "../helpers/or-null";
import { values } from "../helpers/values";
import { openFolderId } from "./open-folder";
import type { AccessCtx } from "./page-roles";

/** The shared folder or drive that gives people access to a page. */
export const InheritedFromSchema = z
  .object({
    id: z.string().openapi({ example: "fd_a1b2c3d4e5f6g7h8" }),
    name: z.string(),
    kind: z.enum(["folder", "drive"]),
    memberCount: z.number().int().openapi({ description: "People in it, with its owner." }),
  })
  .openapi("InheritedFrom");
export const inheritedFromField = orNull(InheritedFromSchema).openapi({
  description:
    "The nearest shared folder or drive whose members have access to the page. Null when there is none or you cannot open it.",
});
export type InheritedFrom = z.infer<typeof InheritedFromSchema>;
type SharedFolder = InheritedFrom & { start: string };

/** The nearest folder with other members, for each of these folders, with one query for all of them. */
export async function inheritedFrom(
  db: Db,
  ctx: AccessCtx,
  folderIds: Iterable<string | null>,
): Promise<ReadonlyMap<string, InheritedFrom>> {
  const ids = distinct(folderIds);
  if (ids.length === 0) return new Map<string, InheritedFrom>();
  const found = await selectRows<SharedFolder>(
    db,
    sql`SELECT * FROM (
      SELECT f.id AS start, a.id, a.name, a.kind, a.id = f.id AS nearest,
        1 + (SELECT count(*) FROM folder_members fm
          JOIN users u ON u.id = fm.user_id AND u.deleted_at IS NULL
          JOIN workspace_members wm ON wm.workspace_id = a.workspace_id AND wm.user_id = u.id AND wm.status = 'active'
          WHERE fm.folder_id = a.id AND u.id <> a.owner_id) AS "memberCount"
      FROM folders f JOIN folders a ON a.id = f.id OR a.id = f.parent_id
      WHERE f.id IN ${values(ids)} AND a.personal = 0
    ) AS ancestors WHERE "memberCount" > 1 ORDER BY nearest`,
  );
  // The nearest folder comes last, so it wins.
  const nearest = new Map(found.map((row) => [row.start, row]));
  return new Map(
    [...nearest]
      .filter(([, row]) => openFolderId(ctx, row.id) !== null)
      .map(([start, { id, name, kind, memberCount }]) => [start, { id, name, kind, memberCount }]),
  );
}
