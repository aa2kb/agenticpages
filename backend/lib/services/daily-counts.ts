import type { MetricItem } from "../contracts/page-list";
import { parameters } from "../helpers/db";
import { requireRow } from "../helpers/require-row";
import { inScope, DAYS, date, day } from "./metric-window";
import type { Selection } from "./metric-window";
/** Select daily totals from the authorized analytics source. */
export async function dailyCounts({
  db,
  workspace,
  ids,
  scope,
  start,
  end,
  source,
}: Selection): Promise<MetricItem[]> {
  if (source === "off") return ids.map((id) => ({ id, daily: null }));
  const daily = new Map(ids.map((id) => [id, Array.from({ length: DAYS }, () => 0)]));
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
  const { rows } = await query;
  for (const row of rows) {
    requireRow(daily.get(row.site_id))[(Date.parse(row.day) - start) / day] = row.n;
  }
  return ids.map((id) => ({ id, daily: requireRow(daily.get(id)) }));
}
