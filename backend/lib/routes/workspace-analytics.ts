import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, eq, gte, inArray, isNull } from "drizzle-orm";

import { comments, pageViewDays, pageVisits, sites } from "../../db/schema";
import type { Site } from "../../db/schema";
import { getWorkspaceAnalytics } from "../contracts/workspace-analytics";
import type { getWorkspaceAnalyticsResponse200 } from "../contracts/workspace-analytics";
import type { Db } from "../helpers/db";
import type { z } from "../helpers/openapi";
import { requireWsAdmin } from "../services/workspaces";
import type { AppEnv } from "../types";
import { aggregateComments } from "./aggregate-comments";
import { aggregateViews } from "./aggregate-views";
import { fillDays } from "./fill-days";
import { since } from "./insight-date";
import { reportScope } from "./report-scope";
import { teamEmails } from "./team-emails";
import { teamStatistics } from "./team-statistics";

type Analytics = z.infer<typeof getWorkspaceAnalyticsResponse200>;
type Members = Awaited<ReturnType<typeof teamEmails>>;
async function workspaceData(
  db: Db,
  {
    workspaceId,
    userId,
    folder,
    days,
  }: { workspaceId: string; userId: string; folder: string | undefined; days: number },
): Promise<{
  pages: Site[];
  fromDate: Date;
  viewRows: (typeof pageViewDays.$inferSelect)[];
  team: Members;
  cms: (typeof comments.$inferSelect)[];
  activeSince: { email: string }[];
}> {
  const pages = await db
    .select()
    .from(sites)
    .where(and(reportScope(workspaceId, userId), folder ? eq(sites.folderId, folder) : undefined));
  const ids = pages.length > 0 ? pages.map((p) => p.id) : ["-"];

  const from = since(days);
  const fromDate = new Date(`${from}T00:00:00Z`);

  const [viewRows, team, cms, activeSince] = await Promise.all([
    db
      .select()
      .from(pageViewDays)
      .where(and(inArray(pageViewDays.siteId, ids), gte(pageViewDays.day, from))),
    teamEmails(db, workspaceId),
    db
      .select()
      .from(comments)
      .where(and(inArray(comments.siteId, ids), isNull(comments.deletedAt))),
    db
      .select({ email: pageVisits.email })
      .from(pageVisits)
      .where(and(inArray(pageVisits.siteId, ids), gte(pageVisits.lastAt, fromDate))),
  ]);
  return { pages, fromDate, viewRows, team, cms, activeSince };
}
type WorkspaceData = Awaited<ReturnType<typeof workspaceData>>;
function workspaceSummary(
  data: WorkspaceData,
  {
    days,
    env,
    workspaceLabel,
  }: { days: number; env: AppEnv["Bindings"]; workspaceLabel: string | null },
): Analytics {
  const { pages, fromDate, viewRows, team, cms, activeSince } = data;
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
      members: team.filter((r) => r.member.status === "active").length,
      activeMembers: activeMembers.size,
    },
    daily: fillDays(
      days,
      [...dayAgg.entries()].map(([day, aggregate]) => ({
        day,
        views: aggregate.views,
        visitors: aggregate.visitors.size,
      })),
    ),
    topPages,
    people,
    readerMix: { team: mix.team.size, guests: mix.guests.size, anonymous: mix.anonymous.size },
    commentsByPage,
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
    return c.json(
      workspaceSummary(data, { days, env: c.env, workspaceLabel: workspace.workspaceSubdomain }),
      200,
    );
  });
}
