import type { Pool } from "pg";

import { parameters } from "../helpers/db";
import { notFound } from "../helpers/errors";
import { countedComment } from "./counted-comment";
import type { PageScope } from "./workspace-scope";

/** Use the same people as Visitors, including unopened shares. Never expose a teammate's history. */
export async function requireVisitor(
  db: Pool,
  scope: PageScope,
  { workspace, visitor }: { workspace: string; visitor: string },
): Promise<void> {
  const found = await db.query(
    parameters(`WITH chosen AS (${scope.sql})
    SELECT 1 FROM chosen s WHERE NOT EXISTS (
      SELECT 1 FROM workspace_members m LEFT JOIN users u ON u.id=m.user_id
      WHERE m.workspace_id=? AND lower(m.email)=? AND u.deleted_at IS NULL)
    AND (EXISTS (SELECT 1 FROM site_shares WHERE site_id=s.id AND email=?)
      OR EXISTS (SELECT 1 FROM page_visits WHERE site_id=s.id AND email=?)
      OR EXISTS (SELECT 1 FROM viewer_activity WHERE site_id=s.id AND lower(email)=?)
      OR EXISTS (SELECT 1 FROM comments c WHERE site_id=s.id AND lower(author_email)=? AND ${countedComment("c")}))
    LIMIT 1`),
    [...scope.args, workspace, ...Array.from({ length: 5 }, () => visitor)],
  );
  if (found.rows.length === 0) throw notFound("No such visitor");
}
