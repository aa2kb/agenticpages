import type { Bindings } from "../types";
import { z } from "../helpers/openapi";

export const siteActivity = z.object({
  source: z.enum(["measured", "viewer", "off"]),
  sessions: z.number().nullable(),
  clicks: z.number().nullable(),
  clickedViews: z.number().nullable(),
  comments: z.number(),
  daily: z.array(z.number()),
});

const day = 86400000;
const date = (epoch: number) => new Date(epoch).toISOString().slice(0, 10);

/** Only receives authorized site IDs. Never return visitor IDs or event details. */
export async function directoryActivity(
  db: Bindings["DB"],
  workspace: string,
  ids: string[],
  source: z.infer<typeof siteActivity>["source"],
) {
  const end = Date.now();
  const start = (Math.floor(end / day) - 29) * day;
  const measured = source === "measured";
  const result = new Map<string, z.infer<typeof siteActivity>>();
  for (let offset = 0; offset < ids.length; offset += 85) {
    const batch = ids.slice(offset, offset + 85);
    for (const id of batch)
      result.set(id, {
        source,
        sessions: measured ? 0 : null,
        clicks: measured ? 0 : null,
        clickedViews: measured ? 0 : null,
        comments: 0,
        daily: Array(30).fill(0),
      });
    const slots = batch.map(() => "?").join(",");
    const comments = await db
      .prepare(
        `SELECT site_id,count(*) n FROM comments WHERE deleted_at IS NULL AND created_at BETWEEN ? AND ?
      AND site_id IN (${slots}) GROUP BY site_id`,
      )
      .bind(start, end, ...batch)
      .all<{ site_id: string; n: number }>();
    for (const r of comments.results) result.get(r.site_id)!.comments = r.n;
    if (source === "off") continue;
    if (measured) {
      const counts = await db
        .prepare(
          `SELECT o.site_id,count(DISTINCT o.session) sessions,sum(o.kind='click') clicks,
        sum(CASE WHEN o.kind='view' AND EXISTS(SELECT 1 FROM observations k WHERE k.view_id=o.id AND k.kind='click'
          AND k.at<=? AND k.site_id=o.site_id AND k.workspace_id=o.workspace_id) THEN 1 ELSE 0 END) clicked
        FROM observations o WHERE o.workspace_id=? AND o.at BETWEEN ? AND ? AND o.site_id IN (${slots}) GROUP BY 1`,
        )
        .bind(end, workspace, start, end, ...batch)
        .all<{ site_id: string; sessions: number; clicks: number; clicked: number }>();
      for (const r of counts.results)
        Object.assign(result.get(r.site_id)!, { sessions: r.sessions, clicks: r.clicks, clickedViews: r.clicked });
    }
    const daily = measured
      ? db
          .prepare(
            `SELECT site_id,date(at/1000,'unixepoch') day,count(*) n FROM observations WHERE workspace_id=? AND kind='view'
            AND at BETWEEN ? AND ? AND site_id IN (${slots}) GROUP BY 1,2`,
          )
          .bind(workspace, start, end, ...batch)
      : db
          .prepare(
            `SELECT site_id,day,sum(views) n FROM page_view_days WHERE day BETWEEN ? AND ?
            AND site_id IN (${slots}) GROUP BY 1,2`,
          )
          .bind(date(start), date(end), ...batch);
    for (const r of (await daily.all<{ site_id: string; day: string; n: number }>()).results) {
      result.get(r.site_id)!.daily[(Date.parse(r.day) - start) / day] = r.n;
    }
  }
  return result;
}
