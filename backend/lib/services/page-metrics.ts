import type { Workspace } from "../../db/schema";
import { parameters } from "../helpers/db";
import { z } from "../helpers/openapi";
import type { Bindings } from "../types";

export const pageMetric = z.enum([
  "visits",
  "comments",
  "clicks",
  "clicked-views",
  "daily",
  "open-comments",
  "guests",
  "owners",
]);
type Metric = z.infer<typeof pageMetric>;
type Source = "off" | "viewer" | "measured";
const day = 86_400_000;
const date = (at: number): string => new Date(at).toISOString().slice(0, 10);

// Caller supplies only authorized pages. Pass the batch of IDs as one JSON array.
/** Load the selected directory metric for the requested pages. */
export async function pageCounts(
  db: Bindings["DB"],
  workspace: Workspace,
  metric: Exclude<Metric, "owners">,
  ids: string[],
  editors: string[],
  source: Source,
  email: string,
) {
  const end = Date.now();
  const start = (Math.floor(end / day) - 29) * day;
  const scope = JSON.stringify(ids);
  const inScope = "site_id IN (SELECT value FROM jsonb_array_elements_text(?))";
  const read = async (query: string, ...args: (string | number)[]) => {
    const { rows: results } = await db.query<{ site_id: string; n: number; matched: number }>(
      parameters(query),
      [...args],
    );
    return new Map(results.map((r) => [r.site_id, r]));
  };
  switch (metric) {
    case "guests": {
      const counts = await read(
        `SELECT site_id,count(*) n FROM site_shares WHERE ${inScope} GROUP BY 1`,
        scope,
      );
      return ids.map((id) => ({ id, guestCount: counts.get(id)?.n ?? 0 }));
    }
    case "comments": {
      const counts = await read(
        `SELECT site_id,count(*) n FROM comments WHERE ${inScope}
        AND deleted_at IS NULL AND created_at BETWEEN ? AND ? GROUP BY 1`,
        scope,
        start,
        end,
      );
      return ids.map((id) => ({ id, comments: counts.get(id)?.n ?? 0 }));
    }
    case "open-comments": {
      if (!workspace.commentsEnabled) {
        return ids.map((id) => ({ id, openComments: 0, commentCount: 0 }));
      }
      // Apply the inbox visibility rule to both the root and the reply. No comment text leaves the database.
      const visible = (alias: "c" | "root"): string => `(${alias}.author_user_id = s.owner_id OR
        lower(${alias}.author_email) = ? OR EXISTS (SELECT 1 FROM workspace_members m
        WHERE m.workspace_id = s.workspace_id AND m.status = 'active'
          AND (m.user_id = ${alias}.author_user_id OR lower(m.email) = lower(${alias}.author_email))))`;
      const restricted = editors.length !== ids.length;
      const counts = await read(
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
    case "daily": {
      if (source === "off") return ids.map((id) => ({ id, daily: null }));
      const daily = new Map(ids.map((id) => [id, Array<number>(30).fill(0)]));
      type Daily = { site_id: string; day: string; n: number };
      const query =
        source === "measured"
          ? db.query<Daily>(
              parameters(`SELECT site_id,to_char(to_timestamp(at/1000.0) AT TIME ZONE 'UTC','YYYY-MM-DD') AS day,count(*) n FROM observations
            WHERE ${inScope} AND workspace_id=? AND kind='view' AND at BETWEEN ? AND ? GROUP BY 1,2`),
              [scope, workspace.id, start, end],
            )
          : db.query<Daily>(
              parameters(`SELECT site_id,day,sum(views) n FROM page_view_days
            WHERE ${inScope} AND day BETWEEN ? AND ? GROUP BY 1,2`),
              [scope, date(start), date(end)],
            );
      for (const r of (await query).rows) {
        daily.get(r.site_id)![(Date.parse(r.day) - start) / day] = r.n;
      }
      return ids.map((id) => ({ id, daily: daily.get(id)! }));
    }
    case "visits": {
      if (source === "off") return ids.map((id) => ({ id, visits: null }));
      const counts =
        source === "measured"
          ? await read(
              `SELECT site_id,count(DISTINCT session) n FROM observations
            WHERE ${inScope} AND workspace_id=? AND at BETWEEN ? AND ? GROUP BY 1`,
              scope,
              workspace.id,
              start,
              end,
            )
          : await read(
              `SELECT site_id,sum(views) n FROM page_view_days WHERE ${inScope}
            AND day BETWEEN ? AND ? GROUP BY 1`,
              scope,
              date(start),
              date(end),
            );
      return ids.map((id) => ({ id, visits: counts.get(id)?.n ?? 0 }));
    }
    case "clicks": {
      if (source !== "measured") return ids.map((id) => ({ id, clicks: null }));
      const counts = await read(
        `SELECT site_id,count(*) n FROM observations
        WHERE ${inScope} AND workspace_id=? AND kind='click' AND at BETWEEN ? AND ? GROUP BY 1`,
        scope,
        workspace.id,
        start,
        end,
      );
      return ids.map((id) => ({ id, clicks: counts.get(id)?.n ?? 0 }));
    }
    case "clicked-views": {
      if (source !== "measured") return ids.map((id) => ({ id, views: null, clickedViews: null }));
      const counts = await read(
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
  }
}
