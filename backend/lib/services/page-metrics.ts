import type { Workspace } from "../../db/schema";
import type { MetricItem } from "../contracts/page-list";
import { parameters } from "../helpers/db";
import type { Bindings } from "../types";
import { dailyCounts } from "./daily-counts";
import { inScope, DAYS, date, day } from "./metric-window";
import type { Selection, Options } from "./metric-window";
import { visibleCommentCounts } from "./visible-comment-counts";

export { pageMetric } from "./metric-window";

function metricReader(
  db: Bindings["DB"],
): (
  query: string,
  ...args: (string | number)[]
) => Promise<Map<string, { site_id: string; n: number; matched: number }>> {
  const readMetric = async (
    query: string,
    ...args: (string | number)[]
  ): Promise<Map<string, { site_id: string; n: number; matched: number }>> => {
    const { rows: results } = await db.query<{ site_id: string; n: number; matched: number }>(
      parameters(query),
      [...args],
    );
    return new Map(results.map((r) => [r.site_id, r]));
  };

  return readMetric;
}
async function commentCounts(selection: Selection): Promise<MetricItem[]> {
  const { db, ids, metric, start } = selection;
  const recent = metric === "comments";
  const counts = await visibleCommentCounts(db, selection, { ids, since: recent ? start : 0 });
  return ids.map((id) => {
    const { comments, openThreads } = counts(id);
    return recent ? { id, comments } : { id, openComments: openThreads, commentCount: comments };
  });
}

async function visitCounts({
  db,
  workspace,
  ids,
  scope,
  start,
  end,
  source,
}: Selection): Promise<MetricItem[]> {
  const readMetric = metricReader(db);
  if (source === "off") return ids.map((id) => ({ id, visits: null }));
  const counts =
    source === "measured"
      ? await readMetric(
          `SELECT site_id,count(DISTINCT session) n FROM observations
            WHERE ${inScope} AND workspace_id=? AND at BETWEEN ? AND ? GROUP BY 1`,
          scope,
          workspace.id,
          start,
          end,
        )
      : await readMetric(
          `SELECT site_id,sum(views) n FROM page_view_days WHERE ${inScope}
            AND day BETWEEN ? AND ? GROUP BY 1`,
          scope,
          date(start),
          date(end),
        );
  return ids.map((id) => ({ id, visits: counts.get(id)?.n ?? 0 }));
}

async function clickCounts({
  db,
  workspace,
  ids,
  scope,
  start,
  end,
  source,
  metric,
}: Selection): Promise<MetricItem[]> {
  const readMetric = metricReader(db);
  if (metric === "clicks") {
    if (source !== "measured") return ids.map((id) => ({ id, clicks: null }));
    const counts = await readMetric(
      `SELECT site_id,count(*) n FROM observations
        WHERE ${inScope} AND workspace_id=? AND kind='click' AND at BETWEEN ? AND ? GROUP BY 1`,
      scope,
      workspace.id,
      start,
      end,
    );
    return ids.map((id) => ({ id, clicks: counts.get(id)?.n ?? 0 }));
  }

  if (source !== "measured") return ids.map((id) => ({ id, views: null, clickedViews: null }));
  const counts = await readMetric(
    `SELECT o.site_id,count(*) n,
        count(*) FILTER (WHERE EXISTS(SELECT 1 FROM observations k WHERE k.view_id=o.id AND k.kind='click'
          AND k.at<=? AND k.site_id=o.site_id AND k.workspace_id=o.workspace_id)) matched
        FROM observations o WHERE o.${inScope} AND o.workspace_id=? AND o.kind='view'
          AND o.at BETWEEN ? AND ? GROUP BY 1`,
    end,
    scope,
    workspace.id,
    start,
    end,
  );
  return ids.map((id) => ({
    id,
    views: counts.get(id)?.n ?? 0,
    clickedViews: counts.get(id)?.matched ?? 0,
  }));
}

/** Load the selected directory metric for the requested pages. */
export async function pageCounts(
  db: Bindings["DB"],
  workspace: Workspace,

  options: Options,
): Promise<MetricItem[]> {
  const { metric, ids } = options;
  const end = Date.now();
  const start = (Math.floor(end / day) - (DAYS - 1)) * day;
  const scope = JSON.stringify(ids);

  const selection = { db, workspace, scope, start, end, ...options };
  const readMetric = metricReader(db);
  switch (metric) {
    case "guests": {
      const counts = await readMetric(
        `SELECT site_id,count(*) n FROM site_shares WHERE ${inScope} GROUP BY 1`,
        scope,
      );
      return ids.map((id) => ({ id, guestCount: counts.get(id)?.n ?? 0 }));
    }
    case "comments":
    case "open-comments": {
      return commentCounts(selection);
    }
    case "daily": {
      return dailyCounts(selection);
    }
    case "visits": {
      return visitCounts(selection);
    }
    case "clicked-views":
    case "clicks": {
      return clickCounts(selection);
    }
  }
}
