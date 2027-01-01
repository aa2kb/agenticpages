import type { OpenAPIHono } from "@hono/zod-openapi";

import { op } from "../contracts/dashboard";
import type { DashboardFilters as Filters } from "../contracts/dashboard";
import { badRequest, HttpError } from "../helpers/errors";
import { sha256Hex, signToken } from "../helpers/hash";
import { requireWsAdmin } from "../services/workspaces";
import type { AppEnv } from "../types";
import { dashboardResults } from "./dashboard-results";
import { rankPosition } from "./rank-position";

const day = 86_400_000;
const date = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

function dashboardSites(
  filters: Filters,
  workspaceId: string,
  userId: string,
): { sites: string; params: (string | number)[] } {
  const { kind, q: query } = filters;
  const sites =
    `SELECT id,name,kind FROM sites WHERE workspace_id=? AND status='active'` +
    ` AND NOT EXISTS (SELECT 1 FROM folders f WHERE f.id=sites.folder_id AND f.personal=1 AND f.owner_id<>?)${
      kind ? " AND kind=?" : ""
    }${query ? " AND strpos(lower(name),lower(?))>0" : ""}`;
  const params: (string | number)[] = [workspaceId, userId];
  if (kind) params.push(kind);
  if (query) params.push(query);
  return { sites, params };
}
const CURSOR_MS = 900_000;
function dashboardTraffic(
  filters: Filters,
  { workspaceId, userId }: { workspaceId: string; userId: string },
  { measured, at, from }: { measured: boolean; at: number; from: number },
): { traffic: string; sites: string; params: (string | number)[] } {
  const { sites, params } = dashboardSites(filters, workspaceId, userId);
  const { group } = filters;
  const byDay = group === "day";

  const dayKey = measured
    ? "to_char(to_timestamp(o.at/1000.0) AT TIME ZONE 'UTC','YYYY-MM-DD')"
    : "o.day";
  const key = byDay ? dayKey : "s.id";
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
  if (measured) params.push(at, workspaceId, from, at);
  else params.push(date(from), date(at));

  return { traffic, sites, params };
}
function dashboardWindow(
  at: number,
  days: number,
  group: string,
): { start: number; compare: boolean; from: number } {
  const start = (Math.floor(at / day) + 1 - days) * day;
  // Comparisons beyond 90 days exceed observation retention.
  const compare = group === "day" && days !== 90;
  return { start, compare, from: compare ? start - days * day : start };
}
/** Register the workspace dashboard query. */
export function registerDashboard(api: OpenAPIHono<AppEnv>): void {
  api.openapi(op, async (c) => {
    const { workspace } = await requireWsAdmin(c, c.req.valid("param").ws);
    const { cursor, limit, ...filters } = c.req.valid("query");
    const { group, q: query } = filters;
    if (query && group === "day") throw badRequest("Search requires site or threads");
    const source =
      filters.source ??
      (workspace.detailedAnalytics && workspace.analyticsEnabled ? "measured" : "viewer");
    const measured = source === "measured";
    const secret = c.env.TOKEN_ENCRYPTION_KEY;
    if (!secret) throw new HttpError(503, "not_configured", "Dashboard unavailable");
    const scope = await sha256Hex(
      JSON.stringify([workspace.id, c.get("user").id, filters, source]),
    );
    const resume = await rankPosition(secret, cursor, { operation: "dashboard", scope });
    const at = resume?.at ?? Date.now();
    const days = Number(filters.days);
    const { start, compare, from } = dashboardWindow(at, days, group);
    const queryData = dashboardTraffic(
      filters,
      { workspaceId: workspace.id, userId: c.get("user").id },
      { measured, at, from },
    );
    const token = async (rank: number, key: string): Promise<string> =>
      signToken(secret, { t: "dashboard", scope, at, rank, key, exp: at + CURSOR_MS });

    const page = await dashboardResults(c.env.DB, queryData, {
      start,
      days,
      compare,
      at,
      measured,
      limit,
      resume,
      group,
      token,
    });
    c.header("cache-control", "private, no-store");
    return c.json({ source, asOf: at, days, ...page }, 200);
  });
}
