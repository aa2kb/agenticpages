import type { OpenAPIHono } from "@hono/zod-openapi";

import { parameters } from "../helpers/db";
import { badRequest, HttpError } from "../helpers/errors";
import { sha256Hex, signToken, verifyToken } from "../helpers/hash";
import { defineOp, jsonResponse, z } from "../helpers/openapi";
import { rankCursor } from "../helpers/token-claims";
import { requireWsAdmin, wsParam } from "../services/workspaces";
import type { AppEnv } from "../types";

const day = 86_400_000;
const date = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
const query = z.object({
  group: z.enum(["day", "site", "threads"]).default("day"),
  days: z.enum(["7", "30", "90"]).default("30"),
  source: z.enum(["viewer", "measured"]).optional(),
  kind: z.enum(["page", "presentation", "website", "app"]).optional(),
  q: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().min(1).max(4096).optional(),
});
const counts = z.object({ views: z.number(), matched: z.number(), clicks: z.number().nullable() });
const item = counts.extend({
  key: z.string(),
  label: z.string(),
  kind: z.string().nullable(),
  openThreads: z.number().nullable(),
  page: z.number(),
  presentation: z.number(),
  website: z.number(),
  app: z.number(),
});
const op = defineOp({
  method: "get",
  path: "/api/workspaces/{ws}/dashboard/traffic",
  operationId: "getWorkspaceDashboard",
  summary: "Workspace traffic by day, site or unresolved discussion count",
  description:
    "Admins only. UTC days including today. Measured counts visible views, matched views had a click. Viewer counts opens, matched opens had a known reader, clicks are null. Kinds reflect current site types. Day pages include whole-period totals and the previous period for 7 or 30 days. Threads are currently open discussions created within the period. Use q for site search and nextCursor with identical filters.",
  tags: ["Insights"],
  access: "user",
  cli: "analytics dashboard",
  cliExample: "agenticpages analytics dashboard --days 30 --group site",
  request: { params: wsParam, query },
  responses: {
    200: jsonResponse(
      z.object({
        source: z.enum(["viewer", "measured"]),
        asOf: z.number(),
        days: z.number(),
        total: counts.nullable(),
        previous: counts.nullable(),
        items: z.array(item),
        nextCursor: z.string().nullable(),
      }),
    ),
  },
});

type Row = z.infer<typeof item>;
export function registerDashboard(api: OpenAPIHono<AppEnv>): void {
  api.openapi(op, async (c) => {
    const { workspace: w } = await requireWsAdmin(c, c.req.valid("param").ws);
    const { cursor, limit, ...filters } = c.req.valid("query");
    const { group, kind, q } = filters;
    if (q && group === "day") throw badRequest("Search requires site or threads");
    const source =
      filters.source ?? (w.detailedAnalytics && w.analyticsEnabled ? "measured" : "viewer");
    const measured = source === "measured";
    const secret = c.env.TOKEN_ENCRYPTION_KEY;
    if (!secret) throw new HttpError(503, "not_configured", "Dashboard unavailable");
    const scope = await sha256Hex(JSON.stringify([w.id, c.get("user").id, filters, source]));
    const resume = cursor ? await verifyToken(secret, cursor, rankCursor) : null;
    if (cursor && (!resume || resume.t !== "dashboard" || resume.scope !== scope)) {
      throw badRequest("Expired or mismatched dashboard cursor");
    }
    const at = resume?.at ?? Date.now();
    const days = Number(filters.days);
    const start = (Math.floor(at / day) + 1 - days) * day;
    // A 90-day comparison would reach beyond observation retention.
    const compare = group === "day" && days !== 90;
    const from = compare ? start - days * day : start;
    const sites =
      `SELECT id,name,kind FROM sites WHERE workspace_id=? AND status='active'` +
      ` AND NOT EXISTS (SELECT 1 FROM folders f WHERE f.id=sites.folder_id AND f.personal=1 AND f.owner_id<>?)${
        kind ? " AND kind=?" : ""
      }${q ? " AND strpos(lower(name),lower(?))>0" : ""}`;
    const params: (string | number)[] = [w.id, c.get("user").id];
    if (kind) params.push(kind);
    if (q) params.push(q);
    const byDay = group === "day";
    const key = byDay
      ? measured
        ? "to_char(to_timestamp(o.at/1000.0) AT TIME ZONE 'UTC','YYYY-MM-DD')"
        : "o.day"
      : "s.id";
    const view = measured ? "(o.kind='view')::int" : "o.views";
    const matched = measured
      ? "CASE WHEN o.kind='view' AND EXISTS(SELECT 1 FROM observations k WHERE k.view_id=o.id AND k.kind='click' AND k.at<=? AND k.workspace_id=o.workspace_id AND k.site_id=o.site_id) THEN 1 ELSE 0 END"
      : "o.views*o.known";
    const split = ["page", "presentation", "website", "app"]
      .map((k) => `sum(CASE WHEN s.kind='${k}' THEN ${view} ELSE 0 END) AS ${k}`)
      .join(",");
    const traffic = `SELECT ${key} AS k,sum(${view}) AS views,sum(${matched}) AS matched,${measured ? "count(*) FILTER (WHERE o.kind='click')" : "NULL"} AS clicks,${split}
      FROM chosen s JOIN ${measured ? "observations" : "page_view_days"} o ON o.site_id=s.id
      WHERE ${measured ? "o.workspace_id=? AND o.kind IN ('view','click') AND o.at BETWEEN ? AND ?" : "o.day BETWEEN ? AND ?"} GROUP BY 1`;
    if (measured) params.push(at, w.id, from, at);
    else params.push(date(from), date(at));
    const empty = { views: 0, matched: 0, clicks: measured ? 0 : null };
    let items: Row[];
    let total: z.infer<typeof counts> | null = null;
    let previous: z.infer<typeof counts> | null = null;
    let nextCursor: string | null = null;
    const token = (rank: number, key: string): Promise<string> =>
      signToken(secret, { t: "dashboard", scope, at, rank, key, exp: at + 900_000 });
    if (byDay) {
      // Bound to at most 90 aggregate rows regardless of workspace size.
      const { rows: results } = await c.env.DB.query<Row & { k: string }>(
        parameters(`WITH chosen AS (${sites}) ${traffic}`),
        [...params],
      );
      const rows = new Map(results.map((r) => [r.k, r]));
      const sum = (current: boolean): { views: number; matched: number; clicks: number | null } =>
        results.reduce(
          (acc, r) => {
            if (r.k >= date(start) === current) {
              acc.views += r.views;
              acc.matched += r.matched;
              if (acc.clicks !== null) acc.clicks += r.clicks ?? 0;
            }
            return acc;
          },
          { ...empty },
        );
      total = sum(true);
      previous = compare ? sum(false) : null;
      const offset = resume?.rank ?? 0;
      items = Array.from({ length: Math.min(limit, days - offset) }, (_, i) => {
        const key = date(start + (offset + i) * day);
        const { k: _key, ...r } = rows.get(key) ?? {
          k: key,
          ...empty,
          page: 0,
          presentation: 0,
          website: 0,
          app: 0,
        };
        return { ...r, key, label: key, kind: null, openThreads: null };
      });
      if (offset + limit < days) nextCursor = await token(offset + limit, "");
    } else {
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
      items = (await c.env.DB.query<Row>(parameters(sql), [...params])).rows;
      if (items.length > limit) {
        items.pop();
        const last = items.at(-1)!;
        nextCursor = await token(last[sort]!, last.key);
      }
    }
    c.header("cache-control", "private, no-store");
    return c.json({ source, asOf: at, days, total, previous, items, nextCursor }, 200);
  });
}
