import type { Pool } from "pg";

import type { deviceResult } from "../contracts/visitor-activity";
import { devices } from "../contracts/visitor-activity";
import { parameters } from "../helpers/db";
import type { z } from "../helpers/openapi";

const day = 86_400_000;
const date = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
const since = (at: number, days: number): number => (Math.floor(at / day) + 1 - days) * day;

type Scope = { sql: string; args: string[] };

type DeviceResult = z.infer<typeof deviceResult>;
type Counts = DeviceResult["items"][number];

/** Count devices using observations or viewer totals and include unknown devices. */

export async function breakdown(
  db: Pool,
  scope: Scope,
  {
    days,
    enabled,
    measuredWorkspace,
    visitor,
  }: {
    days: number;
    enabled: boolean;
    measuredWorkspace?: string | undefined;
    visitor?: string | undefined;
  },
): Promise<DeviceResult> {
  const at = Date.now();
  const from = since(at, days);
  const args: (string | number)[] = [...scope.args];
  let query: string;
  if (measuredWorkspace) {
    query = `SELECT coalesce(o.device,'Unknown') device, count(*) FILTER (WHERE o.kind='view') views, count(*) FILTER (WHERE o.kind='click') clicks,
      count(DISTINCT o.session) sessions FROM observations o JOIN chosen s ON s.id=o.site_id
      WHERE o.workspace_id=? AND o.at BETWEEN ? AND ? AND o.kind IN ('view','click')${visitor ? " AND o.reader=?" : ""} GROUP BY 1`;
    args.push(measuredWorkspace, from, at, ...(visitor ? [visitor] : []));
  } else {
    // Use the exact page-stat totals even for dates before device collection started.
    // Missing observations are Unknown, never inferred from a visitor's later activity.
    const byDevice = visitor
      ? "SELECT device,count(*) views FROM chosen s JOIN reader_opens d ON d.site_id=s.id WHERE d.reader=? AND d.at BETWEEN ? AND ? GROUP BY device"
      : "SELECT device,sum(views) views FROM chosen s JOIN viewer_device_days d ON d.site_id=s.id WHERE d.day BETWEEN ? AND ? GROUP BY device";
    query = `, classified AS (${byDevice})
      SELECT device,views,NULL clicks,NULL sessions FROM classified WHERE device IN ('Mobile','Desktop','Tablet')
      UNION ALL SELECT 'Unknown',greatest(0,coalesce(sum(v.views),0) -
        coalesce((SELECT sum(views) FROM classified WHERE device IN ('Mobile','Desktop','Tablet')),0)),NULL,NULL
        FROM chosen s JOIN page_view_days v ON v.site_id=s.id WHERE v.day BETWEEN ? AND ?${visitor ? " AND v.known=1 AND v.visitor=?" : ""}`;
    if (visitor) args.push(visitor, from, at);
    else args.push(date(from), date(at));
    args.push(date(from), date(at), ...(visitor ? [visitor] : []));
  }
  const { rows: results } = await db.query<Counts>(
    parameters(`WITH chosen AS (${scope.sql}) ${query}`),
    [...args],
  );

  return summarizeDevices(results, { enabled, days, measuredWorkspace });
}
function summarizeDevices(
  results: Counts[],
  {
    enabled,
    days,
    measuredWorkspace,
  }: { enabled: boolean; days: number; measuredWorkspace: string | undefined },
): DeviceResult {
  const empty = measuredWorkspace ? 0 : null;
  return {
    source: measuredWorkspace ? "measured" : "viewer",
    enabled,
    days,
    items: devices.map(
      (device) =>
        results.find((r) => r.device === device) ?? {
          device,
          views: 0,
          clicks: empty,
          sessions: empty,
        },
    ),
  };
}
