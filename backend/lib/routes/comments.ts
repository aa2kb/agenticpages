import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { Context } from "hono";

import { comments } from "../../db/schema";
import type { Comment } from "../../db/schema";
import {
  REPLY_MAX,
  listComments,
  addComment,
  updateComment,
  deleteComment,
} from "../contracts/comments";
import type { Db } from "../helpers/db";
import { badRequest, forbidden, notFound, unauthorized } from "../helpers/errors";
import { newId } from "../helpers/ids";
import { limits, limitRequest } from "../helpers/ratelimit";
import { assertSameOrigin } from "../middleware/auth";
import { atLeast } from "../services/permissions";
import type { AppEnv } from "../types";
import { isMine } from "./comment-author";
import { registerInbox } from "./comment-inbox";
import { commentLocation } from "./comment-location";
import type { Viewer } from "./comment-team";
import { threadOf } from "./comment-thread";
import { commentVisibilityFor } from "./comment-visibility";
import { openPage } from "./open-comment-page";
import { pageComments } from "./page-comments";
import { isTeam } from "./team-author";
import { visibleThreads } from "./visible-threads";

export { ThreadSchema } from "../contracts/comments";

export { commentCountsByEmail } from "./comment-counts";
function writeCheck(c: Context<AppEnv>): void {
  if (c.get("via") !== "api_key") assertSameOrigin(c);
}

async function loadThread(db: Db, id: string): Promise<Comment> {
  const [row] = await db
    .select()
    .from(comments)
    .where(and(eq(comments.id, id), isNull(comments.deletedAt)))
    .limit(1);
  if (!row) throw notFound("No such comment");
  return row;
}

function checkReply(
  parent: Comment,
  page: Awaited<ReturnType<typeof openPage>>,
  length: number,
): void {
  const { site, viewer, role, who, ws } = page;
  if (parent.siteId !== site.id || parent.parentId) {
    throw badRequest("Reply to a thread on this page", "invalid_parent");
  }
  if (parent.internal && !atLeast(role, "edit")) throw notFound("No such comment");

  const visibility = commentVisibilityFor(site, ws);
  const authorAllowed = isMine(who, parent) || isTeam(viewer, parent);
  if (visibility === "own" && !atLeast(role, "edit") && !authorAllowed) {
    throw notFound("No such comment");
  }
  if (length > REPLY_MAX) {
    throw badRequest(`Replies can be up to ${REPLY_MAX} characters`, "too_long");
  }
}
function registerAddComment(api: OpenAPIHono<AppEnv>): void {
  api.openapi(addComment, async (c) => {
    writeCheck(c);
    const { id } = c.req.valid("param");
    const body = c.req.valid("json");
    const db = c.get("db");
    const page = await openPage(c, id);
    const { site, who, viewer } = page;
    if (who.kind === "anonymous") throw unauthorized("Verify your email to comment");
    requireCommentAccess(page, { internal: body.internal });
    await limitRequest(c, `comment:${who.email}`, limits.comment);
    if (body.parentId) {
      const parent = await loadThread(db, body.parentId);
      checkReply(parent, page, body.body.length);
    }
    const cid = newId("cm");
    await db.insert(comments).values({
      id: cid,
      siteId: site.id,
      parentId: body.parentId ?? null,
      authorUserId: who.userId,
      authorEmail: who.email,
      authorName: who.name,
      body: body.body,
      ...commentLocation(body),
    });
    // A reply reopens a resolved thread.
    if (body.parentId) {
      await db
        .update(comments)
        .set({ resolvedAt: null, resolvedBy: null })
        .where(eq(comments.id, body.parentId));
    }
    return c.json({ thread: await threadOf(db, viewer, body.parentId ?? cid) }, 201);
  });
}

function requireCommentAccess(
  page: Awaited<ReturnType<typeof openPage>>,
  options: { internal?: boolean | undefined },
): void {
  const { site, ws, role } = page;
  if (!site.commentsEnabled) throw forbidden("Comments are turned off for this page");
  if (ws && !ws.commentsEnabled) throw forbidden("Comments are turned off for this workspace");
  if (!atLeast(role, "comment")) throw forbidden("You can view this page but not comment on it");
  if (options.internal && !atLeast(role, "edit")) {
    throw forbidden("Only people who can edit the page can leave internal notes");
  }
}
function commentChanges(
  viewer: Viewer,
  row: Comment,
  patch: { body?: string | undefined; resolved?: boolean | undefined },
): Partial<Comment> {
  const { role, who } = viewer;
  const set: Partial<Comment> = {};
  if (patch.body !== undefined) {
    if (!isMine(who, row)) throw forbidden("Only its author can edit a comment");
    if (row.parentId && patch.body.length > REPLY_MAX) {
      throw badRequest(`Replies can be up to ${REPLY_MAX} characters`, "too_long");
    }
    set.body = patch.body;
    set.updatedAt = new Date();
  }
  if (patch.resolved !== undefined) {
    if (row.parentId) throw badRequest("Resolve the thread, not a reply", "not_a_thread");
    if (!isMine(who, row) && !atLeast(role, "edit")) {
      throw forbidden("Only the thread's author or people who can edit the page can resolve it");
    }
    if (patch.resolved) {
      set.resolvedAt = new Date();
      set.resolvedBy = who.email;
    } else {
      set.resolvedAt = null;
      set.resolvedBy = null;
    }
  }

  return set;
}
function registerUpdateComment(api: OpenAPIHono<AppEnv>): void {
  api.openapi(updateComment, async (c) => {
    writeCheck(c);
    const { id } = c.req.valid("param");
    const patch = c.req.valid("json");
    const db = c.get("db");
    const row = await loadThread(db, id);
    const { site, ws, who, role, viewer } = await openPage(c, row.siteId);
    if (!site.commentsEnabled || ws?.commentsEnabled === false || !atLeast(role, "comment")) {
      throw forbidden("Commenting is unavailable");
    }
    if (who.kind === "anonymous") throw unauthorized("Verify your email first");
    if (row.internal && !atLeast(role, "edit")) throw notFound("No such comment");
    const set = commentChanges(viewer, row, patch);
    if (Object.keys(set).length > 0) {
      await db.update(comments).set(set).where(eq(comments.id, row.id));
    }
    return c.json({ thread: await threadOf(db, viewer, row.parentId ?? row.id) }, 200);
  });
}

/** Register thread reads, comment changes and the workspace inbox. */
export function registerComments(api: OpenAPIHono<AppEnv>): void {
  api.openapi(listComments, async (c) => {
    const { id } = c.req.valid("param");
    const { status = "all" } = c.req.valid("query");
    const { site, ws, viewer } = await openPage(c, id);
    const enabled = site.commentsEnabled && (ws?.commentsEnabled ?? true);
    const visibility = commentVisibilityFor(site, ws);
    c.header("cache-control", "private, no-store");
    if (!enabled) return c.json({ enabled, visibility, hidden: 0, threads: [] }, 200);
    const rows = await pageComments(c.get("db"), [site.id]);
    const { threads, hidden } = visibleThreads(viewer, rows, { visibility, status });
    return c.json({ enabled, visibility, hidden, threads }, 200);
  });
  registerAddComment(api);
  registerUpdateComment(api);
  api.openapi(deleteComment, async (c) => {
    writeCheck(c);
    const { id } = c.req.valid("param");
    const db = c.get("db");
    const row = await loadThread(db, id);
    const { who, role } = await openPage(c, row.siteId);
    if (who.kind === "anonymous") throw unauthorized("Verify your email first");
    if (!isMine(who, row) && !atLeast(role, "manage")) {
      throw forbidden("Only its author or the page's managers can delete a comment");
    }
    const now = new Date();
    await db
      .update(comments)
      .set({ deletedAt: now })
      .where(sql`${comments.id} = ${row.id} or ${comments.parentId} = ${row.id}`);
    return c.json({ ok: true as const }, 200);
  });
  registerInbox(api);
}
