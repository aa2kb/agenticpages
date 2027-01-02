import { and, eq, isNull, or, sql } from "drizzle-orm";
import type { Context } from "hono";

import { comments } from "../../db/schema";
import type { Comment } from "../../db/schema";
import type { Db } from "../helpers/db";
import { notFound } from "../helpers/errors";
import type { AppEnv } from "../types";
import type { CommentPage } from "./find-comment-page";
import { findPage } from "./find-comment-page";
import { seesComment } from "./sees-comment";

/** A comment with the thread it belongs to. A thread is its own root. */
type Located = { comment: Comment; root: Comment };

async function locate(db: Db, id: string): Promise<Located | null> {
  const parent = sql`(select parent_id from comments as reply where reply.id = ${id})`;
  const rows = await db
    .select()
    .from(comments)
    .where(and(isNull(comments.deletedAt), or(eq(comments.id, id), eq(comments.id, parent))));
  const comment = rows.find((row) => row.id === id);
  const root = comment?.parentId ? rows.find((row) => row.id === comment.parentId) : comment;
  return comment && root ? { comment, root } : null;
}

/**
 * A comment the caller sees, with its thread and page. Anything else looks missing. Pass the page
 * that is already open to accept only its comments.
 */
export async function visibleComment(
  c: Context<AppEnv>,
  id: string,
  opened?: CommentPage,
): Promise<Located & { page: CommentPage }> {
  const found = await locate(c.get("db"), id);
  const page = found && (opened ?? (await findPage(c, found.root.siteId)));
  if (
    !page ||
    page.site.id !== found.root.siteId ||
    !seesComment(page.viewer, found.root, found.comment)
  ) {
    throw notFound("No such comment");
  }
  return { ...found, page };
}
