import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, gte, inArray, sql } from "drizzle-orm";

import { comments, pageViewDays, pageVisits, sites } from "../../db/schema";
import type { Folder, Site } from "../../db/schema";
import { getWorkspaceAnalytics } from "../contracts/workspace-analytics";
import type { getWorkspaceAnalyticsResponse200 } from "../contracts/workspace-analytics";
import type { Db } from "../helpers/db";
import type { z } from "../helpers/openapi";
import { requireWsAdmin } from "../services/workspaces";
import type { AppEnv } from "../types";
import { aggregateComments } from "./aggregate-comments";
import { aggregateViews } from "./aggregate-views";
import { commentsByFolder } from "./comments-by-folder";
import { countedComment } from "./counted-comment";
import { earlierReaders } from "./earlier-readers";
import { fillDays } from "./fill-days";
import { since } from "./insight-date";
import { reportFolders } from "./report-folders";
import { reportScope } from "./report-scope";
import { teamEmails } from "./team-emails";
import { teamStatistics } from "./team-statistics";
import { withSubfolders } from "./with-subfolders";

type Analytics = z.infer<typeof getWorkspaceAnalyticsResponse200>;
type Members = Awaited<ReturnType<typeof teamEmails>>;
type Scope = { workspaceId: string; userId: string; folder: string | undefined; days: number };
async function workspaceData(
  db: Db,
  { workspaceId, userId, folder, days }: Scope,
): Promise<{
  pages: Site[];
  folders: Map<string, Folder>;
  fromDate: Date;
  viewRows: (typeof pageViewDays.$inferSelect)[];
  team: Members;
  cms: (typeof comments.$inferSelect)[];
  activeSince: { email: string }[];
  earlier: Set<string>;
}> {
  const scope = reportScope(workspaceId, userId);
  const folders = await reportFolders(db, workspaceId, userId);
  const inFolder =
    folder === undefined ? undefined : inArray(sites.folderId, withSubfolders(folders, folder));
  const pages = await db.select().from(sites).where(and(scope, inFolder));
  const ids = pages.length > 0 ? pages.map((p) => p.id) : ["-"];

  const from = since(days);
  const fromDate = new Date(`${from}T00:00:00Z`);

  const counted = sql.raw(countedComment("comments"));
  const [viewRows, team, cms, activeSince, earlier] = await Promise.all([
    db
      .select()
      .from(pageViewDays)
      .where(and(inArray(pageViewDays.siteId, ids), gte(pageViewDays.day, from))),
    teamEmails(db, workspaceId),
    db
      .select()
      .from(comments)
      .where(and(inArray(comments.siteId, ids), counted)),
    db
      .select({ email: pageVisits.email })
      .from(pageVisits)
      .where(and(inArray(pageVisits.siteId, ids), gte(pageVisits.lastAt, fromDate))),
    earlierReaders(db, scope, fromDate),
  ]);
  return { pages, folders, fromDate, viewRows, team, cms, activeSince, earlier };
}
type DayTotals = ReturnType<typeof aggregateViews>["dayAgg"];
type ReaderTotals = Pick<Analytics["totals"], "newReaders" | "repeatReaders">;

const dailySeries = (days: number, dayAgg: DayTotals): Analytics["daily"] =>
  fillDays(
    days,
    Array.from(dayAgg, ([day, { views, visitors }]) => ({ day, views, visitors: visitors.size })),
  );

function readerTotals(guests: Set<string>, earlier: Set<string>): ReaderTotals {
  const repeatReaders = [...guests].filter((email) => earlier.has(email)).length;
  return { newReaders: guests.size - repeatReaders, repeatReaders };
}

type WorkspaceData = Awaited<ReturnType<typeof workspaceData>>;
function workspaceSummary(
  data: WorkspaceData,
  {
    days,
    env,
    workspaceLabel,
  }: { days: number; env: AppEnv["Bindings"]; workspaceLabel: string | null },
): Omit<Analytics, "analyticsEnabled"> {
  const { pages, folders, fromDate, viewRows, team, cms, activeSince, earlier } = data;
  const byId = new Map(pages.map((p) => [p.id, p]));

  const teamSet = new Set(team.map((r) => r.member.email.toLowerCase()));

  const { pageAgg, dayAgg, mix, allVisitors } = aggregateViews(viewRows, teamSet);
  const { recentCms, topPages, commentsByPage } = aggregateComments(
    cms,
    { pageAgg, fromDate },
    { env, workspaceLabel, byId },
  );
  const { people, activeMembers } = teamStatistics(activeSince, {
    team,
    teamSet,
    pages,
    fromDate,
    pageAgg,
    recentCms,
  });
  return {
    days,
    totals: {
      views: viewRows.reduce((n, r) => n + r.views, 0),
      visitors: allVisitors.size,
      pages: pages.filter((p) => !p.archivedAt).length,
      published: pages.filter((p) => p.createdAt >= fromDate).length,
      comments: recentCms.length,
      replies: recentCms.filter((m) => m.parentId !== null).length,
      ...readerTotals(mix.guests, earlier),
      members: team.filter((r) => r.member.status === "active").length,
      activeMembers: activeMembers.size,
    },
    daily: dailySeries(days, dayAgg),
    topPages,
    people,
    readerMix: { team: mix.team.size, guests: mix.guests.size, anonymous: mix.anonymous.size },
    commentsByPage,
    commentsByFolder: commentsByFolder(recentCms, byId, folders),
  };
}
/** Register workspace analytics for admins. */
export function registerWorkspaceAnalytics(api: OpenAPIHono<AppEnv>): void {
  api.openapi(getWorkspaceAnalytics, async (c) => {
    const { ws: ref } = c.req.valid("param");
    const query = c.req.valid("query");
    const days = Number(query.days ?? "30");
    const db = c.get("db");
    const { workspace } = await requireWsAdmin(c, ref);
    const data = await workspaceData(db, {
      workspaceId: workspace.id,
      userId: c.get("user").id,
      folder: query.folder,
      days,
    });
    const workspaceLabel = workspace.workspaceSubdomain;
    const summary = workspaceSummary(data, { days, env: c.env, workspaceLabel });
    return c.json({ analyticsEnabled: workspace.analyticsEnabled, ...summary }, 200);
  });
}
