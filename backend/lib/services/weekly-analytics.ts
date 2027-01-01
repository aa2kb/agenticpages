import { and, asc, eq, gte } from "drizzle-orm";

import type { Site } from "../../db/schema";
import { analyticsWeekly } from "../../db/schema";
import type { Db } from "../helpers/db";
import { weekStartOf } from "./week-start-of";

const DAY = 86_400_000;

export type WeeklyAnalytics = {
  weeks: {
    weekStart: string;
    visitors: number;
    pageviews: number;
    sessions: number;
    avgSessionDuration: number;
    bounceRate: number;
    syncedAt: string;
  }[];
  summary: {
    visitors: number | null;
    pageviews: number | null;
    sessions: number | null;
    avgSessionDuration: number | null;
    bounceRate: number | null;
    syncedAt: string | null;
  };
};

const num = (v: string | null): number | null => (v == null ? null : Number(v));

/** The last `weeks` weeks (oldest first) plus the site's totals. */
export async function weeklyAnalytics(
  db: Db,
  site: Site,

  { weeks, now = Date.now() }: { weeks: number; now?: number },
): Promise<WeeklyAnalytics> {
  const from = weekStartOf(Date.parse(`${weekStartOf(now)}T00:00:00Z`) - (weeks - 1) * 7 * DAY);
  const rows = await db
    .select()
    .from(analyticsWeekly)
    .where(and(eq(analyticsWeekly.siteId, site.id), gte(analyticsWeekly.weekStart, from)))
    .orderBy(asc(analyticsWeekly.weekStart));
  return {
    weeks: rows.map((row) => ({
      weekStart: row.weekStart,
      visitors: row.visitors,
      pageviews: row.pageviews,
      sessions: row.sessions,
      avgSessionDuration: Number(row.avgSessionDuration),
      bounceRate: Number(row.bounceRate),
      syncedAt: row.syncedAt.toISOString(),
    })),
    summary: {
      visitors: site.analyticsVisitors,
      pageviews: site.analyticsPageviews,
      sessions: site.analyticsSessions,
      avgSessionDuration: num(site.analyticsAvgSessionDuration),
      bounceRate: num(site.analyticsBounceRate),
      syncedAt: site.analyticsSyncedAt ? site.analyticsSyncedAt.toISOString() : null,
    },
  };
}
