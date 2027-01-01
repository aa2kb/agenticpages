/**
 * Visitor numbers. The serving Worker writes one Analytics Engine datapoint per page view
 * (blobs: siteId, path, visitorHash, referrer, country). A nightly job reads them back through the Analytics Engine
 * SQL API, rolls them up into weeks and stores them in PostgreSQL, so the console and API read cheap rows.
 */
import { and, asc, eq, gte, inArray } from "drizzle-orm";

import { analyticsWeekly, sites } from "../../db/schema";
import type { Site } from "../../db/schema";
import type { Db } from "../helpers/db";
import { HttpError } from "../helpers/errors";
import { readJson } from "../helpers/read-json";
import type { Bindings } from "../types";
import { readVisitorDays } from "./read-visitor-days";
import type { VisitorDay } from "./read-visitor-days";
import { rollupWeeks } from "./rollup-weeks";
import { weekStartOf } from "./week-start-of";

type Fetch = typeof fetch;
export const AE_DATASET = "agenticpages_hits";
const DAY = 86_400_000;
/** Rows per query. A day of one visitor is one row, so this covers a very busy week. */
const ROW_LIMIT = 100_000;

export type WeekRollup = {
  siteId: string;
  weekStart: string;
  visitors: number;
  pageviews: number;
  sessions: number;
  avgSessionDuration: string;
  bounceRate: string;
};

async function queryVisitorDays(env: Bindings, since: Date, doFetch: Fetch): Promise<VisitorDay[]> {
  if (!env.CF_ANALYTICS_TOKEN || !env.CF_ACCOUNT_ID) {
    throw new HttpError(503, "not_configured", "Analytics are not set up on this server yet");
  }
  // Only the dataset name (a constant) and a number are put into the SQL text.
  const sinceSeconds = Math.floor(since.getTime() / 1000);
  const query = `SELECT blob1 AS site_id, formatDateTime(timestamp, '%Y-%m-%d') AS day, blob3 AS visitor, SUM(_sample_interval) AS views, toUnixTimestamp(max(timestamp)) - toUnixTimestamp(min(timestamp)) AS seconds FROM ${AE_DATASET} WHERE timestamp >= toDateTime(${sinceSeconds}) GROUP BY site_id, day, visitor LIMIT ${ROW_LIMIT}`;
  const res = await doFetch(
    `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(env.CF_ACCOUNT_ID)}/analytics_engine/sql`,
    {
      method: "POST",
      headers: { authorization: `Bearer ${env.CF_ANALYTICS_TOKEN}` },
      body: query,
    },
  ).catch(() => {
    throw new HttpError(502, "analytics_error", "Could not reach Cloudflare analytics");
  });
  if (!res.ok) {
    throw new HttpError(502, "analytics_error", `Cloudflare analytics answered HTTP ${res.status}`);
  }
  const visits = readVisitorDays(await readJson(res));
  if (!visits) {
    throw new HttpError(502, "analytics_error", "Cloudflare analytics sent an unexpected answer");
  }
  return visits;
}

export type SyncResult = { processed: number; updated: number; weeks: number };

/**
 * Reads the last `weeks` weeks (current one included) from Analytics Engine, stores the weekly rows and refreshes
 * the totals on each site. Safe to run again: weeks are replaced, not added to.
 */
export async function syncAnalytics(
  env: Bindings,
  db: Db,
  opt: { weeks?: number | undefined; fetch?: Fetch; now?: number } = {},
): Promise<SyncResult> {
  const weeks = Math.min(Math.max(opt.weeks ?? 2, 1), 12);
  const now = opt.now ?? Date.now();
  const since = new Date(Date.parse(`${weekStartOf(now)}T00:00:00Z`) - (weeks - 1) * 7 * DAY);
  const rows = await queryVisitorDays(env, since, opt.fetch ?? fetch);
  const rollups = rollupWeeks(rows);

  const known = new Set<string>();
  const ids = [...new Set(rollups.map((r) => r.siteId))];
  for (let i = 0; i < ids.length; i += 50) {
    for (const site of await db
      .select({ id: sites.id })
      .from(sites)
      .where(inArray(sites.id, ids.slice(i, i + 50)))) {
      known.add(site.id);
    }
  }
  const syncedAt = new Date(now);
  const touched = new Set<string>();
  for (const row of rollups) {
    if (!known.has(row.siteId)) continue;
    await db
      .insert(analyticsWeekly)
      .values({ ...row, syncedAt })
      .onConflictDoUpdate({
        target: [analyticsWeekly.siteId, analyticsWeekly.weekStart],
        set: {
          visitors: row.visitors,
          pageviews: row.pageviews,
          sessions: row.sessions,
          avgSessionDuration: row.avgSessionDuration,
          bounceRate: row.bounceRate,
          syncedAt,
        },
      });
    touched.add(row.siteId);
  }
  for (const siteId of touched) await refreshSiteTotals(db, siteId, syncedAt);
  return {
    processed: rows.length,
    updated: touched.size,
    weeks: rollups.filter((r) => known.has(r.siteId)).length,
  };
}

/** All-time totals on the site row, from its weekly rows. Averages are weighted by sessions. */
async function refreshSiteTotals(db: Db, siteId: string, syncedAt: Date): Promise<void> {
  const weeks = await db.select().from(analyticsWeekly).where(eq(analyticsWeekly.siteId, siteId));
  const sessions = weeks.reduce((n, w) => n + w.sessions, 0);
  const weighted = (pick: (w: (typeof weeks)[number]) => string): number =>
    sessions ? weeks.reduce((n, w) => n + Number(pick(w)) * w.sessions, 0) / sessions : 0;
  await db
    .update(sites)
    .set({
      // Visitors are counted per week, so this is "visits by distinct people per week" added up.
      analyticsVisitors: weeks.reduce((n, w) => n + w.visitors, 0),
      analyticsPageviews: weeks.reduce((n, w) => n + w.pageviews, 0),
      analyticsSessions: sessions,
      analyticsAvgSessionDuration: weighted((w) => w.avgSessionDuration).toFixed(2),
      analyticsBounceRate: weighted((w) => w.bounceRate).toFixed(4),
      analyticsSyncedAt: syncedAt,
    })
    .where(eq(sites.id, siteId));
}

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
  weeks: number,
  now = Date.now(),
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

export { weekStartOf } from "./week-start-of";
export { rollupWeeks } from "./rollup-weeks";
