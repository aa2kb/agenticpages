import type { OpenAPIHono } from "@hono/zod-openapi";
import { eq, sql } from "drizzle-orm";

import { comments } from "../../db/schema";
import type { Comment } from "../../db/schema";
import { deleteComment, updateComment } from "../contracts/comments";
import { badRequest, forbidden, unauthorized } from "../helpers/errors";
import { atLeast } from "../services/permissions";
import type { AppEnv } from "../types";
import { checkReplyLength } from "./check-reply-length";
import { isMine } from "./comment-author";
import type { Viewer } from "./comment-team";
import { threadOf } from "./comment-thread";
import { writeCheck } from "./comment-write-check";
import { visibleComment } from "./visible-comment";

type Patch = { body?: string | undefined; resolved?: boolean | undefined };

function textChange({ who }: Viewer, row: Comment, body: string): Partial<Comment> {
  if (!isMine(who, row)) throw forbidden("Only its author can edit a comment");
  if (row.parentId) checkReplyLength(body);
  return { body, updatedAt: new Date() };
}
function statusChange({ who, role }: Viewer, row: Comment, { resolved }: Patch): Partial<Comment> {
  if (row.parentId) throw badRequest("Resolve the thread, not a reply", "not_a_thread");
  if (!isMine(who, row) && !atLeast(role, "edit")) {
    throw forbidden("Only the thread's author or people who can edit the page can resolve it");
  }
  return resolved
    ? { resolvedAt: new Date(), resolvedBy: who.email }
    : { resolvedAt: null, resolvedBy: null };
}
const commentChanges = (viewer: Viewer, row: Comment, patch: Patch): Partial<Comment> => ({
  ...(patch.body === undefined ? {} : textChange(viewer, row, patch.body)),
  ...(patch.resolved === undefined ? {} : statusChange(viewer, row, patch)),
});

function registerUpdateComment(api: OpenAPIHono<AppEnv>): void {
  api.openapi(updateComment, async (c) => {
    writeCheck(c);
    const db = c.get("db");
    const { comment, root, page } = await visibleComment(c, c.req.valid("param").id);
    const { site, ws, who, role, viewer } = page;
    if (!site.commentsEnabled || ws?.commentsEnabled === false || !atLeast(role, "comment")) {
      throw forbidden("Commenting is unavailable");
    }
    if (who.kind === "anonymous") throw unauthorized("Verify your email first");
    const set = commentChanges(viewer, comment, c.req.valid("json"));
    if (Object.keys(set).length > 0) {
      await db.update(comments).set(set).where(eq(comments.id, comment.id));
    }
    return c.json({ thread: await threadOf(db, viewer, root.id) }, 200);
  });
}
function registerDeleteComment(api: OpenAPIHono<AppEnv>): void {
  api.openapi(deleteComment, async (c) => {
    writeCheck(c);
    const { comment, page } = await visibleComment(c, c.req.valid("param").id);
    if (page.who.kind === "anonymous") throw unauthorized("Verify your email first");
    if (!isMine(page.who, comment) && !atLeast(page.role, "manage")) {
      throw forbidden("Only its author or the page's managers can delete a comment");
    }
    await c
      .get("db")
      .update(comments)
      .set({ deletedAt: new Date() })
      .where(sql`${comments.id} = ${comment.id} or ${comments.parentId} = ${comment.id}`);
    return c.json({ ok: true as const }, 200);
  });
}

/** Register changes to one comment by id. */
export function registerChangeComment(api: OpenAPIHono<AppEnv>): void {
  registerUpdateComment(api);
  registerDeleteComment(api);
}
