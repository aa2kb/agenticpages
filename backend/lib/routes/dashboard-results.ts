import type { Pool } from "pg";

import type { counts, DashboardFilters as Filters, item } from "../contracts/dashboard";
import { parameters } from "../helpers/db";
import type { z } from "../helpers/openapi";
import { requireRow } from "../helpers/require-row";
import type { rankCursor } from "../helpers/token-claims";

const day = 86_400_000;
const date = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

type Row = z.infer<typeof item>;

type Count = z.infer<typeof counts>;
type Traffic = { sites: string; traffic: string; params: (string | number)[] };
type Data = {
  items: Row[];
  nextCursor: string | null;
  total: Count | null;
  previous: Count | null;
};
type Period = {
  start: number;
  days: number;
  compare: boolean;
  at: number;
  measured: boolean;
  limit: number;
  resume: z.infer<typeof rankCursor> | null;
  group: Filters["group"];
  token: (rank: number, key: string) => Promise<string>;
};
function sumDays(
  results: (Row & { k: string })[],
  empty: Count,
  { start, period }: { start: number; period: "current" | "previous" },
): Count {
  const acc = { ...empty };
  for (const row of results) {
    if (row.k >= date(start) === (period === "current")) {
      acc.views += row.views;
      acc.matched += row.matched;
      if (acc.clicks !== null) acc.clicks += row.clicks ?? 0;
    }
  }
  return acc;
}
async function daily(
  db: Pool,
  { sites, traffic, params }: Traffic,
  { measured, limit, resume, token, start, compare, days }: Period,
): Promise<Data> {
  const empty = { views: 0, matched: 0, clicks: measured ? 0 : null };

  let nextCursor: string | null = null;

  // Bound to at most 90 aggregate rows regardless of workspace size.
  const { rows: results } = await db.query<Row & { k: string }>(
    parameters(`WITH chosen AS (${sites}) ${traffic}`),
    [...params],
  );
  const rows = new Map(results.map((r) => [r.k, r]));

  const total = sumDays(results, empty, { start, period: "current" });
  const previous = compare ? sumDays(results, empty, { start, period: "previous" }) : null;
  const offset = resume?.rank ?? 0;
  const items = Array.from({ length: Math.min(limit, days - offset) }, (_, i) => {
    const key = date(start + (offset + i) * day);
    const { k: _key, ...row } = rows.get(key) ?? {
      k: key,
      ...empty,
      page: 0,
      presentation: 0,
      website: 0,
      app: 0,
    };
    return { ...row, key, label: key, kind: null, openThreads: null };
  });
  if (offset + limit < days) nextCursor = await token(offset + limit, "");

  return { items, total, previous, nextCursor };
}
async function ranked(
  db: Pool,
  { sites, traffic, params }: Traffic,
  { group, limit, resume, token, measured, start, at }: Period,
): Promise<Data> {
  let nextCursor: string | null = null;

  const sort = group === "threads" ? "openThreads" : "views";
  const order = sort === "openThreads" ? '"openThreads"' : "views";
  params.push(start, at);
  if (resume) params.push(resume.rank, resume.rank, resume.key);
  params.push(limit + 1);
  const sql = `WITH chosen AS (${sites}), traffic AS (${traffic}),
        threads AS (SELECT site_id,count(*) n FROM comments JOIN chosen ON chosen.id=comments.site_id
          WHERE parent_id IS NULL AND deleted_at IS NULL AND resolved_at IS NULL AND created_at BETWEEN ? AND ? GROUP BY site_id),
        ranked AS (SELECT s.id AS key,s.name AS label,s.kind,coalesce(n,0) AS "openThreads",coalesce(views,0) AS views,coalesce(matched,0) AS matched,
          ${measured ? "coalesce(clicks,0)" : "NULL"} AS clicks,coalesce(page,0) page,coalesce(presentation,0) presentation,coalesce(website,0) website,coalesce(app,0) app
          FROM chosen s LEFT JOIN traffic t ON t.k=s.id LEFT JOIN threads a ON a.site_id=s.id)
        SELECT * FROM ranked WHERE ${group === "threads" ? '"openThreads">0' : "true"} ${resume ? `AND (${order}<? OR (${order}=? AND key>?))` : ""}
        ORDER BY ${order} DESC,key LIMIT ?`;

  const { rows: items } = await db.query<Row>(parameters(sql), [...params]);
  if (items.length > limit) {
    items.pop();
    const last = requireRow(items.at(-1));
    nextCursor = await token(requireRow(last[sort]), last.key);
  }

  return { items, total: null, previous: null, nextCursor };
}
/** Page through a daily series or ranked site results for one dashboard snapshot. */

export async function dashboardResults(db: Pool, query: Traffic, period: Period): Promise<Data> {
  return period.group === "day" ? daily(db, query, period) : ranked(db, query, period);
}
