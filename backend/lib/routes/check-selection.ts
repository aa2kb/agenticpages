import type { Pool } from "pg";

import { parameters } from "../helpers/db";
import { notFound } from "../helpers/errors";
import { requireVisitor } from "./require-visitor";
import { workspaceScope } from "./workspace-scope";

/** The chosen page and visitor must be in the workspace. Anything else is not found. */
export async function checkSelection(
  db: Pool,
  { workspace, actor }: { workspace: { id: string }; actor: string },
  query: { site?: string | undefined; visitor?: string | undefined },
): Promise<{ analytics_enabled: number } | null> {
  const [page] = await Promise.all([
    query.site
      ? db
          .query<{ analytics_enabled: number }>(
            parameters(workspaceScope(workspace.id, actor, { site: query.site }).sql),
            [workspace.id, actor, query.site],
          )
          .then((r) => r.rows[0])
      : null,
    query.visitor
      ? requireVisitor(db, workspaceScope(workspace.id, actor), {
          workspace: workspace.id,
          visitor: query.visitor,
        })
      : null,
  ]);
  if (query.site && !page) throw notFound("No such site");

  return page ?? null;
}
