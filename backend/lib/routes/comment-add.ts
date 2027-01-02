import type { OpenAPIHono } from "@hono/zod-openapi";
import { eq } from "drizzle-orm";
import type { Context } from "hono";

import { comments } from "../../db/schema";
import type { Comment } from "../../db/schema";
import { addComment } from "../contracts/comments";
import { badRequest, forbidden, unauthorized } from "../helpers/errors";
import { newId } from "../helpers/ids";
import { limits, limitRequest } from "../helpers/ratelimit";
import { atLeast } from "../services/permissions";
import type { AppEnv } from "../types";
import { checkReplyLength } from "./check-reply-length";
import { commentLocation } from "./comment-location";
import { threadOf } from "./comment-thread";
import { writeCheck } from "./comment-write-check";
import type { CommentPage } from "./find-comment-page";
import { openPage } from "./open-comment-page";
import { visibleComment } from "./visible-comment";

/** Apply the switches and the role that every comment change needs. */
function requireCommentAccess(
  { site, ws, role }: CommentPage,
  options: { internal?: boolean | undefined },
): void {
  if (!site.commentsEnabled) throw forbidden("Comments are turned off for this page");
  if (ws && !ws.commentsEnabled) throw forbidden("Comments are turned off for this workspace");
  if (!atLeast(role, "comment")) throw forbidden("You can view this page but not comment on it");
  if (options.internal && !atLeast(role, "edit")) {
    throw forbidden("Only people who can edit the page can leave internal notes");
  }
}

async function replyTarget(
  c: Context<AppEnv>,
  page: CommentPage,
  reply: { body: string; parentId?: string | undefined },
): Promise<Comment | null> {
  if (!reply.parentId) return null;
  const { comment } = await visibleComment(c, reply.parentId, page);
  if (comment.parentId) throw badRequest("Reply to a thread, not a reply", "invalid_parent");
  checkReplyLength(reply.body);
  return comment;
}

/** Register new threads and replies. */
export function registerAddComment(api: OpenAPIHono<AppEnv>): void {
  api.openapi(addComment, async (c) => {
    writeCheck(c);
    const body = c.req.valid("json");
    const db = c.get("db");
    const page = await openPage(c, c.req.valid("param").id);
    const { site, who, viewer } = page;
    if (who.kind === "anonymous") throw unauthorized("Verify your email to comment");
    requireCommentAccess(page, { internal: body.internal });
    await limitRequest(c, `comment:${who.email}`, limits.comment);
    const root = await replyTarget(c, page, body);
    const cid = newId("cm");
    await db.insert(comments).values({
      id: cid,
      siteId: site.id,
      parentId: root?.id ?? null,
      authorUserId: who.userId,
      authorEmail: who.email,
      authorName: who.name,
      body: body.body,
      version: site.activeVersion,
      ...commentLocation(body, root),
    });
    // A reply reopens a resolved thread.
    if (root) {
      await db
        .update(comments)
        .set({ resolvedAt: null, resolvedBy: null })
        .where(eq(comments.id, root.id));
    }
    return c.json({ thread: await threadOf(db, viewer, root?.id ?? cid) }, 201);
  });
}
