import type { OpenAPIHono } from "@hono/zod-openapi";
import { eq, isNull } from "drizzle-orm";

import { sites } from "../../db/schema";
import type { Comment, Site, Workspace } from "../../db/schema";
import { commentsInbox } from "../contracts/comment-inbox";
import type { ThreadSchema } from "../contracts/comments";
import type { Db } from "../helpers/db";
import { notFound } from "../helpers/errors";
import type { z } from "../helpers/openapi";
import { loadAccess, visiblePages } from "../services/permissions";
import type { AccessCtx, PageRole } from "../services/permissions";
import { viewerUrl } from "../services/siteviews";
import { displayName, resolveWorkspace } from "../services/workspaces";
import type { AppEnv } from "../types";
import type { Team } from "./comment-team";
import { workspaceTeam } from "./comment-team";
import { commentVisibilityFor } from "./comment-visibility";
import type { Identity } from "./identify";
import { pageComments } from "./page-comments";
import { visibleThreads } from "./visible-threads";

type InboxThread = z.infer<typeof ThreadSchema>;
type InboxPage = { site: Site; role: PageRole };
type Stats = { open: number; internal: number; resolved: number };
function matchesFilter(thread: InboxThread, filter: string): boolean {
  if (filter === "open") return !thread.resolved;
  if (filter === "resolved") return thread.resolved;
  if (filter === "internal") return thread.internal;
  return true;
}
function countThreads(threads: InboxThread[], stats: Stats): void {
  for (const t of threads) {
    if (t.internal) stats.internal++;
    if (t.resolved) stats.resolved++;
    else stats.open++;
  }
}
/** The time of the newest comment the person can see, so hidden ones never change the order. */
function newestComment(threads: InboxThread[]): number {
  const seen = threads.flatMap((thread) => [thread, ...thread.replies]);
  return Math.max(...seen.map((comment) => new Date(comment.createdAt).getTime()));
}
type InboxContext = {
  env: AppEnv["Bindings"];
  workspace: Workspace;
  who: Identity;
  members: Team;
  filter: string;
};
type InboxResult = {
  stats: Stats;
  groups: {
    page: { id: string; name: string; subdomain: string; viewerUrl: string };
    open: number;
    total: number;
    threads: InboxThread[];
  }[];
};
function inboxGroups(pages: InboxPage[], rows: Comment[], input: InboxContext): InboxResult {
  const { env, workspace, who, members, filter } = input;
  const bySite = new Map<string, Comment[]>();
  for (const commentRow of rows) {
    bySite.set(commentRow.siteId, [...(bySite.get(commentRow.siteId) ?? []), commentRow]);
  }
  const stats = { open: 0, internal: 0, resolved: 0 };
  const groups = [];
  for (const page of pages) {
    const list = bySite.get(page.site.id);
    if (!list || list.length === 0) continue;
    const viewer = {
      ...members,
      who,
      role: page.role,
      ownerId: page.site.ownerId,
      visibility: commentVisibilityFor(page.site, workspace),
    };
    const { threads } = visibleThreads(viewer, list);
    countThreads(threads, stats);
    const shown = threads.filter((thread) => matchesFilter(thread, filter));
    if (shown.length === 0) continue;
    groups.push({
      page: {
        id: page.site.id,
        name: page.site.name,
        subdomain: page.site.subdomain,
        viewerUrl: viewerUrl(env, page.site, workspace.workspaceSubdomain),
      },
      open: threads.filter((t) => !t.resolved).length,
      total: threads.length,
      threads: shown,
      last: newestComment(threads),
    });
  }

  const ordered = groups.toSorted((a, b) => b.last - a.last);
  return { stats, groups: ordered.slice(0, 50).map(({ last: _last, ...group }) => group) };
}
/** The pages of the inbox. One page is found also when it is archived. */
async function inboxPages(
  db: Db,
  access: AccessCtx,
  siteId: string | undefined,
): Promise<InboxPage[]> {
  if (siteId === undefined) {
    return visiblePages(db, access, isNull(sites.archivedAt));
  }
  const found = await visiblePages(db, access, eq(sites.id, siteId));
  if (found.length === 0) throw notFound("No such page");
  return found;
}
/** Build the workspace comment inbox and statistics for the selected pages. */
export function registerInbox(api: OpenAPIHono<AppEnv>): void {
  api.openapi(commentsInbox, async (c) => {
    const { ws: ref } = c.req.valid("param");
    const { filter = "open", mine, site } = c.req.valid("query");
    const db = c.get("db");
    const user = c.get("user");
    const ws = await resolveWorkspace(c, ref);
    const ctx = await loadAccess(db, ws.workspace, {
      userId: user.id,
      email: user.email,
      platformAdmin: user.isAdmin,
    });
    let pages = await inboxPages(db, ctx, site);
    if (mine === "true") pages = pages.filter((p) => p.site.ownerId === user.id);
    const rows = await pageComments(
      db,
      pages.map((p) => p.site.id),
    );
    const members = await workspaceTeam(db, ws.workspace);
    const who: Identity = {
      kind: "user",
      userId: user.id,
      email: user.email.toLowerCase(),
      name: displayName(user),
      platformAdmin: user.isAdmin,
    };
    return c.json(
      inboxGroups(pages, rows, {
        env: c.env,
        workspace: ws.workspace,
        who,
        members,
        filter,
      }),
      200,
    );
  });
}
