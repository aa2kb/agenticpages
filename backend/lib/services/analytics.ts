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
import type { Bindings } from "../types";

type Fetch = typeof fetch;
export const AE_DATASET = "agenticpages_hits";
const DAY = 86_400_000;
/** Rows per query. A day of one visitor is one row, so this covers a very busy week. */
const ROW_LIMIT = 100_000;

/** Monday (UTC) of the week `time` is in, as YYYY-MM-DD. */
export function weekStartOf(time: number | Date): string {
  const d = new Date(typeof time === "number" ? time : time.getTime());
  const day = (d.getUTCDay() + 6) % 7; // Monday = 0
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day))
    .toISOString()
    .slice(0, 10);
}

export type VisitorDay = {
  siteId: string;
  day: string;
  visitor: string;
  views: number;
  seconds: number;
};
export type WeekRollup = {
  siteId: string;
  weekStart: string;
  visitors: number;
  pageviews: number;
  sessions: number;
  avgSessionDuration: string;
  bounceRate: string;
};

/** Groups per-visitor-per-day rows into weekly numbers. A "session" is one visitor on one day; a bounce is a one-page session. */
export function rollupWeeks(rows: VisitorDay[]): WeekRollup[] {
  const groups = new Map<string, VisitorDay[]>();
  for (const r of rows) {
    const key = `${r.siteId}|${weekStartOf(Date.parse(`${r.day}T00:00:00Z`))}`;
    (groups.get(key) ?? groups.set(key, []).get(key)!).push(r);
  }
  return [...groups].map(([key, list]) => {
    const [siteId, weekStart] = key.split("|") as [string, string];
    const sessions = list.length;
    const bounces = list.filter((r) => r.views <= 1).length;
    const seconds = list.reduce((sum, r) => sum + r.seconds, 0);
    return {
      siteId,
      weekStart,
      visitors: new Set(list.map((r) => r.visitor)).size,
      pageviews: list.reduce((sum, r) => sum + r.views, 0),
      sessions,
      avgSessionDuration: (seconds / sessions).toFixed(2),
      bounceRate: (bounces / sessions).toFixed(4),
    };
  });
}

async function queryVisitorDays(env: Bindings, since: Date, doFetch: Fetch): Promise<VisitorDay[]> {
  if (!env.CF_ANALYTICS_TOKEN || !env.CF_ACCOUNT_ID) {
    throw new HttpError(503, "not_configured", "Analytics are not set up on this server yet");
  }
  // Only the dataset name (a constant) and a number are put into the SQL text.
  const sinceSeconds = Math.floor(since.getTime() / 1000);
  const query = `SELECT blob1 AS site_id, formatDateTime(timestamp, '%Y-%m-%d') AS day, blob3 AS visitor, SUM(_sample_interval) AS views, toUnixTimestamp(max(timestamp)) - toUnixTimestamp(min(timestamp)) AS seconds FROM ${AE_DATASET} WHERE timestamp >= toDateTime(${sinceSeconds}) GROUP BY site_id, day, visitor LIMIT ${ROW_LIMIT}`;
  let res: Response;
  try {
    res = await doFetch(
      `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(env.CF_ACCOUNT_ID)}/analytics_engine/sql`,
      {
        method: "POST",
        headers: { authorization: `Bearer ${env.CF_ANALYTICS_TOKEN}` },
        body: query,
      },
    );
  } catch {
    throw new HttpError(502, "analytics_error", "Could not reach Cloudflare analytics");
  }
  if (!res.ok) {
    throw new HttpError(502, "analytics_error", `Cloudflare analytics answered HTTP ${res.status}`);
  }
  const body = (await res.json().catch(() => null)) as { data?: Record<string, unknown>[] } | null;
  if (!body || !Array.isArray(body.data)) {
    throw new HttpError(502, "analytics_error", "Cloudflare analytics sent an unexpected answer");
  }
  return body.data
    .map((r) => ({
      siteId: String(r.site_id ?? ""),
      day: String(r.day ?? ""),
      visitor: String(r.visitor ?? ""),
      views: Number(r.views ?? 0),
      seconds: Math.max(0, Number(r.seconds ?? 0)),
    }))
    .filter((r) => r.siteId && /^\d{4}-\d{2}-\d{2}$/.test(r.day) && Number.isFinite(r.views));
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
    for (const s of await db
      .select({ id: sites.id })
      .from(sites)
      .where(inArray(sites.id, ids.slice(i, i + 50)))) {
      known.add(s.id);
    }
  }
  const syncedAt = new Date(now);
  const touched = new Set<string>();
  for (const r of rollups) {
    if (!known.has(r.siteId)) continue;
    await db
      .insert(analyticsWeekly)
      .values({ ...r, syncedAt })
      .onConflictDoUpdate({
        target: [analyticsWeekly.siteId, analyticsWeekly.weekStart],
        set: {
          visitors: r.visitors,
          pageviews: r.pageviews,
          sessions: r.sessions,
          avgSessionDuration: r.avgSessionDuration,
          bounceRate: r.bounceRate,
          syncedAt,
        },
      });
    touched.add(r.siteId);
  }
  for (const siteId of touched) await refreshSiteTotals(db, siteId, syncedAt);
  return {
    processed: rows.length,
    updated: touched.size,
    weeks: rollups.filter((r) => known.has(r.siteId)).length,
  };
}

/** All-time totals on the site row, from its weekly rows. Averages are weighted by sessions. */
async function refreshSiteTotals(db: Db, siteId: string, syncedAt: Date) {
  const weeks = await db.select().from(analyticsWeekly).where(eq(analyticsWeekly.siteId, siteId));
  const sessions = weeks.reduce((n, w) => n + w.sessions, 0);
  const weighted = (pick: (w: (typeof weeks)[number]) => string) =>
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
    weeks: rows.map((r) => ({
      weekStart: r.weekStart,
      visitors: r.visitors,
      pageviews: r.pageviews,
      sessions: r.sessions,
      avgSessionDuration: Number(r.avgSessionDuration),
      bounceRate: Number(r.bounceRate),
      syncedAt: r.syncedAt.toISOString(),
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
