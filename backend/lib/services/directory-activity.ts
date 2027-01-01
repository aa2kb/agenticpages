import { parameters } from "../helpers/db";
import { z } from "../helpers/openapi";
import { requireRow } from "../helpers/require-row";
import type { Bindings } from "../types";

export const siteActivity = z.object({
  source: z.enum(["measured", "viewer", "off"]),
  sessions: z.number().nullable(),
  clicks: z.number().nullable(),
  clickedViews: z.number().nullable(),
  comments: z.number(),
  daily: z.array(z.number()),
});

const day = 86_400_000;
const date = (epoch: number): string => new Date(epoch).toISOString().slice(0, 10);

const DAYS = 30;
const BATCH_SIZE = 85;
type Activity = z.infer<typeof siteActivity>;
type ActivityBatch = {
  workspace: string;
  start: number;
  end: number;
  batch: string[];
  source: Activity["source"];
};
async function measuredCounts(
  db: Bindings["DB"],
  result: Map<string, Activity>,
  { workspace, start, end, batch }: ActivityBatch,
): Promise<void> {
  const slots = batch.map(() => "?").join(",");

  const counts = await db.query<{
    site_id: string;
    sessions: number;
    clicks: number;
    clicked: number;
  }>(
    parameters(`SELECT o.site_id,count(DISTINCT o.session) sessions,count(*) FILTER (WHERE o.kind='click') clicks,
        sum(CASE WHEN o.kind='view' AND EXISTS(SELECT 1 FROM observations k WHERE k.view_id=o.id AND k.kind='click'
          AND k.at<=? AND k.site_id=o.site_id AND k.workspace_id=o.workspace_id) THEN 1 ELSE 0 END) clicked
        FROM observations o WHERE o.workspace_id=? AND o.at BETWEEN ? AND ? AND o.site_id IN (${slots}) GROUP BY 1`),
    [end, workspace, start, end, ...batch],
  );
  for (const row of counts.rows) {
    Object.assign(requireRow(result.get(row.site_id)), {
      sessions: row.sessions,
      clicks: row.clicks,
      clickedViews: row.clicked,
    });
  }
}
async function loadBatch(
  db: Bindings["DB"],
  result: Map<string, Activity>,
  selection: ActivityBatch,
): Promise<void> {
  const { workspace, start, end, batch, source } = selection;
  const measured = source === "measured";
  const slots = batch.map(() => "?").join(",");
  const comments = await db.query<{ site_id: string; n: number }>(
    parameters(`SELECT site_id,count(*) n FROM comments WHERE deleted_at IS NULL AND created_at BETWEEN ? AND ?
      AND site_id IN (${slots}) GROUP BY site_id`),
    [start, end, ...batch],
  );
  for (const row of comments.rows) requireRow(result.get(row.site_id)).comments = row.n;
  if (source === "off") return;

  if (measured) await measuredCounts(db, result, selection);
  type Daily = { site_id: string; day: string; n: number };
  const daily = measured
    ? db.query<Daily>(
        parameters(`SELECT site_id,to_char(to_timestamp(at/1000.0) AT TIME ZONE 'UTC','YYYY-MM-DD') AS day,count(*) n FROM observations WHERE workspace_id=? AND kind='view'
            AND at BETWEEN ? AND ? AND site_id IN (${slots}) GROUP BY 1,2`),
        [workspace, start, end, ...batch],
      )
    : db.query<Daily>(
        parameters(`SELECT site_id,day,sum(views) n FROM page_view_days WHERE day BETWEEN ? AND ?
            AND site_id IN (${slots}) GROUP BY 1,2`),
        [date(start), date(end), ...batch],
      );
  const { rows } = await daily;
  for (const row of rows) {
    requireRow(result.get(row.site_id)).daily[(Date.parse(row.day) - start) / day] = row.n;
  }
}

/** Only receives authorized site IDs. Never return visitor IDs or event details. */
export async function directoryActivity(
  db: Bindings["DB"],
  workspace: string,

  { ids, source }: { ids: string[]; source: Activity["source"] },
): Promise<Map<string, Activity>> {
  const end = Date.now();
  const start = (Math.floor(end / day) - (DAYS - 1)) * day;
  const measured = source === "measured";
  const result = new Map<string, z.infer<typeof siteActivity>>();
  for (let offset = 0; offset < ids.length; offset += BATCH_SIZE) {
    const batch = ids.slice(offset, offset + BATCH_SIZE);
    for (const id of batch) {
      result.set(id, {
        source,
        sessions: measured ? 0 : null,
        clicks: measured ? 0 : null,
        clickedViews: measured ? 0 : null,
        comments: 0,
        daily: Array.from({ length: DAYS }, () => 0),
      });
    }

    await loadBatch(db, result, { workspace, start, end, batch, source });
  }
  return result;
}
