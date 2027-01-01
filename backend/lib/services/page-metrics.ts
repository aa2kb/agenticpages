import type { Workspace } from "../../db/schema";
import type { MetricItem } from "../contracts/page-list";
import { parameters } from "../helpers/db";
import type { Bindings } from "../types";
import { dailyCounts } from "./daily-counts";
import { inScope, DAYS, date, day } from "./metric-window";
import type { Selection, Options } from "./metric-window";

export { pageMetric } from "./metric-window";

// Apply the inbox visibility rule to both the root and the reply. No comment text leaves the database.
const visible = (alias: "c" | "root"): string => `(${alias}.author_user_id = s.owner_id OR
        lower(${alias}.author_email) = ? OR EXISTS (SELECT 1 FROM workspace_members m
        WHERE m.workspace_id = s.workspace_id AND m.status = 'active'
          AND (m.user_id = ${alias}.author_user_id OR lower(m.email) = lower(${alias}.author_email))))`;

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
async function openComments({
  workspace,
  ids,
  editors,
  email,
  scope,
  db,
}: Selection): Promise<MetricItem[]> {
  const readMetric = metricReader(db);
  if (!workspace.commentsEnabled) {
    return ids.map((id) => ({ id, openComments: 0, commentCount: 0 }));
  }

  const restricted = editors.length !== ids.length;
  const counts = await readMetric(
    `SELECT c.site_id,count(*) n,
        count(*) FILTER (WHERE c.parent_id IS NULL AND c.resolved_at IS NULL) matched
        FROM comments c JOIN comments root ON root.id = coalesce(c.parent_id,c.id) AND root.site_id=c.site_id
        JOIN sites s ON s.id=c.site_id
        WHERE c.${inScope} AND c.deleted_at IS NULL AND root.deleted_at IS NULL
        ${
          restricted
            ? `AND (s.id IN (SELECT value FROM jsonb_array_elements_text(?)) OR
          (root.internal=0 AND (coalesce(s.comment_visibility,?)='all' OR
            (${visible("root")} AND ${visible("c")}))))`
            : ""
        }
        GROUP BY 1`,
    scope,
    ...(restricted ? [JSON.stringify(editors), workspace.commentVisibility, email, email] : []),
  );
  return ids.map((id) => ({
    id,
    openComments: counts.get(id)?.matched ?? 0,
    commentCount: counts.get(id)?.n ?? 0,
  }));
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
    case "comments": {
      const counts = await readMetric(
        `SELECT site_id,count(*) n FROM comments WHERE ${inScope}
        AND deleted_at IS NULL AND created_at BETWEEN ? AND ? GROUP BY 1`,
        scope,
        start,
        end,
      );
      return ids.map((id) => ({ id, comments: counts.get(id)?.n ?? 0 }));
    }

    case "open-comments": {
      return openComments(selection);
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
