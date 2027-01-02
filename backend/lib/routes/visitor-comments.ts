import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, count, desc, eq, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import { comments, sites } from "../../db/schema";
import { listVisitorComments } from "../contracts/visitor-comments";
import type { VisitorCommentSchema } from "../contracts/visitor-comments";
import type { z } from "../helpers/openapi";
import { pageMeta } from "../helpers/schemas";
import { threadUrl } from "../services/thread-url";
import { requireWsAdmin } from "../services/workspaces";
import type { AppEnv } from "../types";
import { checkSelection } from "./check-selection";
import { countedComment } from "./counted-comment";
import { pageRef } from "./page-ref";
import { reportScope } from "./report-scope";
import { requireVisitor } from "./require-visitor";
import { workspaceScope } from "./workspace-scope";

type VisitorComment = z.infer<typeof VisitorCommentSchema>;
type Thread = Pick<typeof comments.$inferSelect, "id" | "path" | "resolvedAt">;
type Row = { comment: typeof comments.$inferSelect; thread: Thread };

const first = alias(comments, "first_comment");

function commentView({ comment, thread }: Row, page: VisitorComment["page"]): VisitorComment {
  return {
    id: comment.id,
    threadId: thread.id,
    parentId: comment.parentId,
    page,
    path: thread.path,
    body: comment.body,
    resolved: thread.resolvedAt !== null,
    createdAt: comment.createdAt.toISOString(),
    url: threadUrl(page.viewerUrl, thread),
  };
}

/** List one visitor's comments and replies, by the same rule as the visitor numbers. */
export function registerVisitorComments(api: OpenAPIHono<AppEnv>): void {
  api.openapi(listVisitorComments, async (c) => {
    const { ws, email } = c.req.valid("param");
    const { site, page, limit } = c.req.valid("query");
    const { workspace } = await requireWsAdmin(c, ws);
    const actor = c.get("user").id;
    await checkSelection(c.env.DB, { workspace, actor }, { site });
    const pages = workspaceScope(workspace.id, actor, { site });
    await requireVisitor(c.env.DB, pages, { workspace: workspace.id, visitor: email });
    const db = c.get("db");
    const matches = and(
      reportScope(workspace.id, actor, site),
      eq(sql`lower(${comments.authorEmail})`, email),
      sql.raw(countedComment("comments")),
    );
    const [[counted], found] = await Promise.all([
      db
        .select({ total: count() })
        .from(comments)
        .innerJoin(sites, eq(sites.id, comments.siteId))
        .where(matches),
      db
        .select({ comment: comments, thread: first, site: sites })
        .from(comments)
        .innerJoin(sites, eq(sites.id, comments.siteId))
        .innerJoin(first, eq(first.id, sql`coalesce(${comments.parentId},${comments.id})`))
        .where(matches)
        .orderBy(desc(comments.createdAt), desc(comments.id))
        .limit(limit)
        .offset((page - 1) * limit),
    ]);
    const list = found.map((row) =>
      commentView(row, pageRef(c.env, row.site, workspace.workspaceSubdomain)),
    );
    return c.json({ comments: list, page: pageMeta(counted?.total ?? 0, page, limit) }, 200);
  });
}
