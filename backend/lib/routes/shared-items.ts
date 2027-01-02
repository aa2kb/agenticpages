import { and, eq } from "drizzle-orm";

import { folders, sites } from "../../db/schema";
import type { User } from "../../db/schema";
import type { Db } from "../helpers/db";
import { requireRow } from "../helpers/require-row";
import type { ExternalPage } from "../services/external-pages";
import type { AccessCtx } from "../services/permissions";
import { sharedFolders } from "../services/shared-folders";
import { sharedPages } from "../services/shared-pages";
import { sharedScope } from "../services/shared-scope";
import type { SharedView } from "../services/shared-views";
import { externalFor } from "./external-for";

export type SharedItems = {
  readonly pages: ReadonlySet<string>;
  readonly folders: ReadonlySet<string>;
  readonly external: readonly ExternalPage[];
};

/** The pages and folders of one sharing view in a workspace, with the pages of other workspaces. */
export async function sharedItems(
  db: Db,
  { ctx, user }: { ctx: AccessCtx; user: User },
  view: SharedView,
): Promise<SharedItems> {
  const workspaceId = requireRow(ctx.workspace).id;
  const scope = await sharedScope(db, ctx);
  const [pages, shared, external] = await Promise.all([
    db
      .select({ id: sites.id })
      .from(sites)
      .where(and(eq(sites.workspaceId, workspaceId), sharedPages(db, scope, view))),
    db
      .select({ id: folders.id })
      .from(folders)
      .where(and(eq(folders.workspaceId, workspaceId), sharedFolders(scope, view))),
    externalFor(db, user, view),
  ]);
  return {
    pages: new Set(pages.map(({ id }) => id)),
    folders: new Set(shared.map(({ id }) => id)),
    external,
  };
}
