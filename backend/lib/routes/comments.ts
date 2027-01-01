import type { OpenAPIHono } from "@hono/zod-openapi";
/**
 * Comments on pages: threads with replies, optional pins on the page, internal notes for the team, resolve.
 * Readers (verified email, no account) can comment when the page lets its audience comment.
 * Visibility "own": people who can't edit see only their own threads and the team's. See docs/features/team-workspaces.md.
 */
import { and, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import type { Context } from "hono";

import { comments, sites, workspaceMembers } from "../../db/schema";
import type { Comment, Site, Workspace } from "../../db/schema";
import type { Db } from "../helpers/db";
import { badRequest, forbidden, notFound, unauthorized } from "../helpers/errors";
import { newId } from "../helpers/ids";
import { defineOp, idParam, jsonBody, jsonResponse, z } from "../helpers/openapi";
import { limitRequest } from "../helpers/ratelimit";
import { OkSchema } from "../helpers/schemas";
import { assertSameOrigin } from "../middleware/auth";
import { atLeast, loadAccess, pageRole, visiblePages } from "../services/permissions";
import type { PageRole } from "../services/permissions";
import { viewerUrl } from "../services/siteviews";
import { visibleMember, displayName, resolveWorkspace, wsParam } from "../services/workspaces";
import type { AppEnv } from "../types";
import { commentVisibilityFor, pageIdentity, whoOf, workspaceOf } from "./viewer";
import type { Identity } from "./viewer";

const ROOT_MAX = 450;
const REPLY_MAX = 360;

const AuthorSchema = z.object({
  email: z.string(),
  name: z.string().nullable(),
  team: z.boolean().openapi({ description: "A member of the page's workspace." }),
  you: z.boolean(),
});

const ReplySchema = z
  .object({
    id: z.string(),
    author: AuthorSchema,
    body: z.string(),
    createdAt: z.string().datetime(),
    editedAt: z.string().datetime().nullable(),
  })
  .openapi("CommentReply");

export const ThreadSchema = z
  .object({
    id: z.string().openapi({ example: "cm_a1b2c3d4e5f6g7h8" }),
    siteId: z.string(),
    author: AuthorSchema,
    body: z.string(),
    path: z.string().nullable().openapi({ description: "Page path the comment is about." }),
    pin: z
      .object({
        x: z.number().min(0).max(1).openapi({ description: "Share of the page width." }),
        y: z.number().int().openapi({ description: "Pixels from the top." }),
      })
      .nullable(),
    internal: z.boolean().openapi({ description: "Only people who can edit the page see it." }),
    resolved: z.boolean(),
    resolvedAt: z.string().datetime().nullable(),
    replies: z.array(ReplySchema),
    createdAt: z.string().datetime(),
    editedAt: z.string().datetime().nullable(),
  })
  .openapi("CommentThread");

const siteParam = z.object({ id: idParam("id", "st_a1b2c3d4e5f6g7h8") });
const cmParam = z.object({ id: idParam("id", "cm_a1b2c3d4e5f6g7h8") });
const Status = z.enum(["open", "resolved", "all"]);

const listComments = defineOp({
  method: "get",
  path: "/api/sites/{id}/comments",
  operationId: "listComments",
  summary: "List a page's comments",
  description:
    "Threads with their replies, newest first. Readers signed in with their email can use it in the page viewer.",
  tags: ["Comments"],
  access: "public",
  cli: "comments list",
  cliExample: "agenticpages comments list q3-review --status open",
  request: { params: siteParam, query: z.object({ status: Status.optional() }) },
  responses: {
    200: jsonResponse(
      z.object({
        enabled: z.boolean(),
        visibility: z.enum(["all", "own"]),
        hidden: z
          .number()
          .int()
          .openapi({ description: "Threads you can't see (visibility `own`)." }),
        threads: z.array(ThreadSchema),
      }),
    ),
  },
});
const addComment = defineOp({
  method: "post",
  path: "/api/sites/{id}/comments",
  operationId: "addComment",
  summary: "Comment on a page",
  description: `A new thread (up to ${ROOT_MAX} characters), or a reply with \`parentId\` (up to ${REPLY_MAX}). \`pin\` places it on the page; \`internal\` keeps it to the team.`,
  tags: ["Comments"],
  access: "public",
  cli: "comments add",
  cliExample: 'agenticpages comments add q3-review "Can we add Q2 numbers?" --path /summary',
  request: {
    params: siteParam,
    body: jsonBody(
      z.object({
        body: z.string().trim().min(1).max(ROOT_MAX),
        parentId: z.string().max(64).optional(),
        path: z.string().max(1024).optional(),
        pin: z
          .object({ x: z.number().min(0).max(1), y: z.number().int().min(0).max(1_000_000) })
          .optional(),
        internal: z.boolean().optional(),
      }),
    ),
  },
  responses: { 201: jsonResponse(z.object({ thread: ThreadSchema }), "Created") },
});
const updateComment = defineOp({
  method: "patch",
  path: "/api/comments/{id}",
  operationId: "updateComment",
  summary: "Resolve, reopen or edit a comment",
  description:
    "Resolve or reopen a thread (its author or anyone who can edit the page). Edit the text (its author).",
  tags: ["Comments"],
  access: "public",
  cli: "comments update",
  cliExample: "agenticpages comments update cm_a1b2c3d4e5f6g7h8 --resolved",
  request: {
    params: cmParam,
    body: jsonBody(
      z.object({
        resolved: z.boolean().optional(),
        body: z.string().trim().min(1).max(ROOT_MAX).optional(),
      }),
    ),
  },
  responses: { 200: jsonResponse(z.object({ thread: ThreadSchema })) },
});
const deleteComment = defineOp({
  method: "delete",
  path: "/api/comments/{id}",
  operationId: "deleteComment",
  summary: "Delete a comment",
  description: "Its author or the page's managers. Deleting a thread removes its replies.",
  tags: ["Comments"],
  access: "public",
  cli: "comments delete",
  request: { params: cmParam },
  responses: { 200: jsonResponse(OkSchema) },
});

const InboxGroupSchema = z
  .object({
    page: z.object({
      id: z.string(),
      name: z.string(),
      subdomain: z.string(),
      viewerUrl: z.string().url(),
    }),
    open: z.number().int(),
    total: z.number().int(),
    threads: z.array(ThreadSchema),
  })
  .openapi("CommentGroup");

const commentsInbox = defineOp({
  method: "get",
  path: "/api/workspaces/{ws}/comments",
  operationId: "listWorkspaceComments",
  summary: "Comments across your pages",
  description: "Grouped by page, the most recent first. `filter`: open, internal, resolved or all.",
  tags: ["Comments"],
  access: "user",
  cli: "comments inbox",
  cliExample: "agenticpages comments inbox --filter open",
  request: {
    params: wsParam,
    query: z.object({
      filter: z.enum(["open", "internal", "resolved", "all"]).optional(),
      mine: z.enum(["true", "false"]).optional().openapi({ description: "Only pages you own." }),
    }),
  },
  responses: {
    200: jsonResponse(
      z.object({
        stats: z.object({
          open: z.number().int(),
          internal: z.number().int(),
          resolved: z.number().int(),
        }),
        groups: z.array(InboxGroupSchema),
      }),
    ),
  },
});

// ---------------------------------------------------------------- helpers

type Viewer = { who: Identity; role: PageRole; teamIds: Set<string>; teamEmails: Set<string> };

async function team(db: Db, ws: Workspace | null, site: Pick<Site, "ownerId">) {
  const teamIds = new Set<string>([site.ownerId]);
  const teamEmails = new Set<string>();
  if (ws) {
    const rows = await db
      .select({ userId: workspaceMembers.userId, email: workspaceMembers.email })
      .from(workspaceMembers)
      .where(
        and(
          visibleMember,
          eq(workspaceMembers.workspaceId, ws.id),
          eq(workspaceMembers.status, "active"),
        ),
      );
    for (const r of rows) {
      if (r.userId) teamIds.add(r.userId);
      teamEmails.add(r.email.toLowerCase());
    }
  }
  return { teamIds, teamEmails };
}

const isTeam = (v: Pick<Viewer, "teamIds" | "teamEmails">, c: Comment) =>
  Boolean(
    (c.authorUserId && v.teamIds.has(c.authorUserId)) ||
    v.teamEmails.has(c.authorEmail.toLowerCase()),
  );
const isMine = (who: Identity, c: Comment) =>
  Boolean(
    who.email &&
    c.authorEmail.toLowerCase() === who.email &&
    !(who.kind === "reader" && who.inviteRole && c.authorUserId),
  );

function author(v: Viewer, c: Comment) {
  return { email: c.authorEmail, name: c.authorName, team: isTeam(v, c), you: isMine(v.who, c) };
}

function threadView(v: Viewer, root: Comment, replies: Comment[]) {
  return {
    id: root.id,
    siteId: root.siteId,
    author: author(v, root),
    body: root.body,
    path: root.path,
    pin: root.pinX != null && root.pinY != null ? { x: root.pinX / 1000, y: root.pinY } : null,
    internal: root.internal,
    resolved: Boolean(root.resolvedAt),
    resolvedAt: root.resolvedAt?.toISOString() ?? null,
    replies: replies.map((r) => ({
      id: r.id,
      author: author(v, r),
      body: r.body,
      createdAt: r.createdAt.toISOString(),
      editedAt: r.updatedAt?.toISOString() ?? null,
    })),
    createdAt: root.createdAt.toISOString(),
    editedAt: root.updatedAt?.toISOString() ?? null,
  };
}

/** Threads one viewer may see on one page, with the count of hidden ones. */
function visibleThreads(
  v: Viewer,
  visibility: "all" | "own",
  rows: Comment[],
  status: "open" | "resolved" | "all",
) {
  const editor = atLeast(v.role, "edit");
  const roots = rows.filter((r) => !r.parentId);
  const byParent = new Map<string, Comment[]>();
  for (const r of rows) {
    if (r.parentId) byParent.set(r.parentId, [...(byParent.get(r.parentId) ?? []), r]);
  }
  const sees = (c: Comment) => editor || visibility === "all" || isMine(v.who, c) || isTeam(v, c);
  let hidden = 0;
  const threads = [];
  for (const root of roots) {
    if (root.internal && !editor) continue;
    if (!sees(root)) {
      hidden++;
      continue;
    }
    if (status === "open" && root.resolvedAt) continue;
    if (status === "resolved" && !root.resolvedAt) continue;
    const replies = (byParent.get(root.id) ?? [])
      .filter(sees)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    threads.push(threadView(v, root, replies));
  }
  return { threads, hidden };
}

async function pageComments(db: Db, siteIds: string[]) {
  if (siteIds.length === 0) return [];
  return db
    .select()
    .from(comments)
    .where(
      and(
        sql`${comments.siteId} in (select value from jsonb_array_elements_text(${JSON.stringify(siteIds)}))`,
        isNull(comments.deletedAt),
      ),
    )
    .orderBy(desc(comments.createdAt));
}

/** The page by id (or name), the caller and their role. Pages you can't open look missing. */
async function openPage(c: Context<AppEnv>, ref: string) {
  const db = c.get("db");
  const [site] = await db
    .select()
    .from(sites)
    .where(
      and(
        ref.startsWith("st_") ? eq(sites.id, ref) : eq(sites.subdomain, ref.toLowerCase()),
        eq(sites.status, "active"),
      ),
    )
    .limit(1);
  if (!site) throw notFound("No such page");
  const who = await pageIdentity(c, site);
  const ws = await workspaceOf(db, site);
  const role = await pageRole(db, site, whoOf(who));
  if (!atLeast(role, "view")) throw notFound("No such page");
  const { teamIds, teamEmails } = await team(db, ws, site);
  return { site, ws, who, role, viewer: { who, role, teamIds, teamEmails } satisfies Viewer };
}

function writeCheck(c: Context<AppEnv>) {
  if (c.get("via") !== "api_key") assertSameOrigin(c);
}

async function loadThread(db: Db, id: string) {
  const [row] = await db
    .select()
    .from(comments)
    .where(and(eq(comments.id, id), isNull(comments.deletedAt)))
    .limit(1);
  if (!row) throw notFound("No such comment");
  return row;
}

async function threadOf(db: Db, v: Viewer, rootId: string) {
  const rows = await db
    .select()
    .from(comments)
    .where(
      and(
        isNull(comments.deletedAt),
        sql`(${comments.id} = ${rootId} or ${comments.parentId} = ${rootId})`,
      ),
    );
  const root = rows.find((r) => r.id === rootId)!;
  return threadView(
    v,
    root,
    rows
      .filter((r) => r.parentId === rootId)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()),
  );
}

// ---------------------------------------------------------------- routes

export function registerComments(api: OpenAPIHono<AppEnv>) {
  api.openapi(listComments, async (c) => {
    const { id } = c.req.valid("param");
    const { status = "all" } = c.req.valid("query");
    const { site, ws, viewer } = await openPage(c, id);
    const enabled = site.commentsEnabled && (ws?.commentsEnabled ?? true);
    const visibility = commentVisibilityFor(site, ws);
    c.header("cache-control", "private, no-store");
    if (!enabled) return c.json({ enabled, visibility, hidden: 0, threads: [] }, 200);
    const { threads, hidden } = visibleThreads(
      viewer,
      visibility,
      await pageComments(c.get("db"), [site.id]),
      status,
    );
    return c.json({ enabled, visibility, hidden, threads }, 200);
  });

  api.openapi(addComment, async (c) => {
    writeCheck(c);
    const { id } = c.req.valid("param");
    const body = c.req.valid("json");
    const db = c.get("db");
    const { site, ws, who, role, viewer } = await openPage(c, id);
    if (who.kind === "anonymous") throw unauthorized("Verify your email to comment");
    if (!site.commentsEnabled) throw forbidden("Comments are turned off for this page");
    if (ws && !ws.commentsEnabled) throw forbidden("Comments are turned off for this workspace");
    if (!atLeast(role, "comment")) throw forbidden("You can view this page but not comment on it");
    if (body.internal && !atLeast(role, "edit")) {
      throw forbidden("Only people who can edit the page can leave internal notes");
    }
    await limitRequest(
      c,
      `comment:${who.email}`,
      30,
      10 * 60_000,
      "You're commenting very fast. Try again in a few minutes",
    );
    let rootId: string;
    if (body.parentId) {
      const parent = await loadThread(db, body.parentId);
      if (parent.siteId !== site.id || parent.parentId) {
        throw badRequest("Reply to a thread on this page", "invalid_parent");
      }
      if (parent.internal && !atLeast(role, "edit")) throw notFound("No such comment");
      const visibility = commentVisibilityFor(site, ws);
      if (
        visibility === "own" &&
        !atLeast(role, "edit") &&
        !isMine(who, parent) &&
        !isTeam(viewer, parent)
      ) {
        throw notFound("No such comment");
      }
      if (body.body.length > REPLY_MAX) {
        throw badRequest(`Replies can be up to ${REPLY_MAX} characters`, "too_long");
      }
      rootId = parent.id;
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
      path: body.parentId ? null : (body.path ?? null),
      pinX: !body.parentId && body.pin ? Math.round(body.pin.x * 1000) : null,
      pinY: !body.parentId && body.pin ? body.pin.y : null,
      internal: body.parentId ? false : Boolean(body.internal),
    });
    // A reply reopens a resolved thread.
    if (body.parentId) {
      await db
        .update(comments)
        .set({ resolvedAt: null, resolvedBy: null })
        .where(eq(comments.id, rootId!));
    }
    return c.json({ thread: await threadOf(db, viewer, body.parentId ?? cid) }, 201);
  });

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
      set.resolvedAt = patch.resolved ? new Date() : null;
      set.resolvedBy = patch.resolved ? who.email : null;
    }
    if (Object.keys(set).length > 0) {
      await db.update(comments).set(set).where(eq(comments.id, row.id));
    }
    return c.json({ thread: await threadOf(db, viewer, row.parentId ?? row.id) }, 200);
  });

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

  api.openapi(commentsInbox, async (c) => {
    const { ws: ref } = c.req.valid("param");
    const { filter = "open", mine } = c.req.valid("query");
    const db = c.get("db");
    const user = c.get("user");
    const ws = await resolveWorkspace(c, ref);
    const ctx = await loadAccess(db, ws.workspace, {
      userId: user.id,
      email: user.email,
      platformAdmin: user.isAdmin,
    });
    let pages = (await visiblePages(db, ctx)).filter((p) => !p.site.archivedAt);
    if (mine === "true") pages = pages.filter((p) => p.site.ownerId === user.id);
    const rows = await pageComments(
      db,
      pages.map((p) => p.site.id),
    );
    const { teamIds, teamEmails } = await team(
      db,
      ws.workspace,
      pages[0]?.site ?? { ownerId: user.id },
    );
    for (const p of pages) teamIds.add(p.site.ownerId);
    const who: Identity = {
      kind: "user",
      userId: user.id,
      email: user.email.toLowerCase(),
      name: displayName(user),
      platformAdmin: user.isAdmin,
    };
    const bySite = new Map<string, Comment[]>();
    for (const r of rows) bySite.set(r.siteId, [...(bySite.get(r.siteId) ?? []), r]);
    const stats = { open: 0, internal: 0, resolved: 0 };
    const groups = [];
    for (const p of pages) {
      const list = bySite.get(p.site.id);
      if (!list?.length) continue;
      const v: Viewer = { who, role: p.role, teamIds, teamEmails };
      const { threads } = visibleThreads(
        v,
        commentVisibilityFor(p.site, ws.workspace),
        list,
        "all",
      );
      if (threads.length === 0) continue;
      for (const t of threads) {
        if (t.internal) stats.internal++;
        if (t.resolved) stats.resolved++;
        else stats.open++;
      }
      const shown = threads.filter((t) =>
        filter === "open"
          ? !t.resolved
          : filter === "resolved"
            ? t.resolved
            : filter === "internal"
              ? t.internal
              : true,
      );
      if (shown.length === 0) continue;
      groups.push({
        page: {
          id: p.site.id,
          name: p.site.name,
          subdomain: p.site.subdomain,
          viewerUrl: viewerUrl(c.env, p.site, ws.workspace.workspaceSubdomain),
        },
        open: threads.filter((t) => !t.resolved).length,
        total: threads.length,
        threads: shown,
        last: Math.max(...list.map((r) => r.createdAt.getTime())),
      });
    }
    groups.sort((a, b) => b.last - a.last);
    return c.json({ stats, groups: groups.slice(0, 50).map(({ last: _last, ...g }) => g) }, 200);
  });
}

/** Counts used by insights: comments per author email on a set of pages. */
export async function commentCountsByEmail(db: Db, siteIds: string[]) {
  if (siteIds.length === 0) return new Map<string, number>();
  const rows = await db
    .select({ email: sql<string>`lower(${comments.authorEmail})`, n: sql<number>`count(*)` })
    .from(comments)
    .where(
      and(
        inArray(comments.siteId, siteIds),
        isNull(comments.deletedAt),
        isNotNull(comments.authorEmail),
      ),
    )
    .groupBy(sql`lower(${comments.authorEmail})`);
  return new Map(rows.map((r) => [r.email, Number(r.n)]));
}
