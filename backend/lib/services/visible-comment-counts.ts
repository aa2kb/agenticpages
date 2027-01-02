import { z } from "zod";

import type { Bindings } from "../types";

/** Whose comments count: everything on the pages they edit, and what the others show them. */
export type CommentReader = {
  /** Of the counted pages, the ones this person can edit. */
  editors: string[];
  email: string | null;
  /** They came in through a page link, which proves the address but not the account behind it. */
  invited?: boolean;
};
type Counted = { ids: string[]; since?: number };
type CommentCounts = { comments: number; openThreads: number };
const countRows = z.array(
  z.object({ id: z.string(), comments: z.number(), openThreads: z.number() }),
);

// $2 is the person's email and $3 tells whether they came in through a page link.
const mayRead = (alias: "c" | "root"): string => `(
  (lower(${alias}.author_email) = $2 AND NOT ($3 AND coalesce(${alias}.author_user_id, '') <> ''))
  OR ${alias}.author_user_id = s.owner_id
  OR EXISTS (SELECT 1 FROM workspace_members m WHERE m.workspace_id = s.workspace_id AND m.status = 'active'
    AND (m.user_id = ${alias}.author_user_id OR lower(m.email) = lower(${alias}.author_email))
    AND NOT EXISTS (SELECT 1 FROM users former WHERE former.id = m.user_id AND former.deleted_at IS NOT NULL)))`;

// The rule of routes/sees-comment.ts for counting. Change both together.
const COUNTS = `SELECT c.site_id id, count(*) comments,
    count(*) FILTER (WHERE c.parent_id IS NULL AND c.resolved_at IS NULL) "openThreads"
  FROM comments c JOIN comments root ON root.id = coalesce(c.parent_id, c.id)
    JOIN sites s ON s.id = c.site_id LEFT JOIN workspaces w ON w.id = s.workspace_id
  WHERE c.site_id = ANY($1) AND c.created_at >= $5 AND c.deleted_at IS NULL AND root.deleted_at IS NULL
    AND s.comments_enabled = 1 AND coalesce(w.comments_enabled, 1) = 1
    AND (s.id = ANY($4) OR (root.internal = 0
      AND (coalesce(s.comment_visibility, w.comment_visibility, 'all') = 'all'
        OR (${mayRead("root")} AND ${mayRead("c")}))))
  GROUP BY 1`;

/** Count, for each page, the comments in the threads this person gets in its comment list. */
export async function visibleCommentCounts(
  db: Bindings["DB"],
  { editors, email, invited = false }: CommentReader,
  { ids, since = 0 }: Counted,
): Promise<(id: string) => CommentCounts> {
  const { rows } = await db.query(COUNTS, [ids, email, invited, editors, since]);
  const counts = new Map(countRows.parse(rows).map(({ id, ...row }) => [id, row]));
  return (id) => counts.get(id) ?? { comments: 0, openThreads: 0 };
}
