import type { OpenAPIHono } from "@hono/zod-openapi";

import type { ReportFilters as Filters } from "../contracts/reports";
import { report } from "../contracts/reports";
import { badRequest, HttpError } from "../helpers/errors";
import { sha256Hex, signToken } from "../helpers/hash";
import { requireWsAdmin } from "../services/workspaces";
import type { AppEnv } from "../types";
import { rankPosition } from "./rank-position";
import { reportRows } from "./report-query";

const rate = (n: number, d: number): number | null => (d ? Math.round((1000 * n) / d) / 10 : null);

const DAY = 86_400_000;
const CURSOR_MS = 900_000;
function reportRange(filters: Filters): { geo: boolean; days: number } {
  const { group: groupBy, visitor, session } = filters;
  const detail =
    visitor !== undefined ||
    session !== undefined ||
    ["visitor", "timeline", "browserId", "session", "city", "region"].includes(groupBy);
  const geo = ["city", "region"].includes(groupBy);
  if ((geo || groupBy === "country") && (visitor || session)) {
    throw badRequest("Location details are available for groups only");
  }
  const days = Math.min(Number(filters.days), detail ? 30 : 90);

  return { geo, days };
}
async function nextReportCursor(
  results: { rank: number; key: string }[],
  limit: number,
  { scope, at, secret }: { scope: string; at: number; secret: string },
): Promise<string | null> {
  const more = results.length > limit;
  if (more) results.pop();
  const last = results.at(-1);
  return more && last
    ? signToken(secret, {
        t: "reports",
        scope,
        at,
        rank: last.rank,
        key: last.key,
        exp: at + CURSOR_MS,
      })
    : null;
}
/** Register the workspace activity report. */
export function registerReports(api: OpenAPIHono<AppEnv>): void {
  api.openapi(report, async (c) => {
    const { workspace } = await requireWsAdmin(c, c.req.valid("param").ws);
    const { cursor, limit, ...filters } = c.req.valid("query");

    const { geo, days } = reportRange(filters);
    const secret = c.env.TOKEN_ENCRYPTION_KEY;
    if (!secret) throw new HttpError(503, "not_configured", "Reporting is unavailable");
    const scope = await sha256Hex(JSON.stringify([workspace.id, c.get("user").id, filters]));
    const resume = await rankPosition(secret, cursor, { operation: "reports", scope });
    const at = resume?.at ?? Date.now();
    const start = (Math.floor(at / DAY) + 1 - days) * DAY;

    const results = await reportRows(c.env.DB, filters, {
      workspaceId: workspace.id,
      userId: c.get("user").id,
      at,
      start,
      limit,
      resume,
      geo,
    });
    const nextCursor = await nextReportCursor(results, limit, { scope, at, secret });
    const items = results.map(({ rank: _rank, ...row }) => ({
      ...row,
      ...(geo ? { firstAt: start, lastAt: at, firstView: null, verifiedAt: null } : {}),
      clickRate: rate(row.clickedViews, row.views),
      signInRate: rate(row.successes, row.attempts),
    }));
    c.header("cache-control", "private, no-store");
    return c.json(
      {
        enabled: workspace.analyticsEnabled && workspace.detailedAnalytics,
        days,
        asOf: at,
        items,
        nextCursor,
      },
      200,
    );
  });
}
