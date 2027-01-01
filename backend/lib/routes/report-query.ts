import type { Pool } from "pg";

import type { ReportFilters as Filters, row } from "../contracts/reports";
import { parameters } from "../helpers/db";
import type { z } from "../helpers/openapi";
import type { rankCursor } from "../helpers/token-claims";

type Summary = Omit<z.infer<typeof row>, "clickRate" | "signInRate"> & { rank: number };

const keys: Record<Filters["group"], string> = {
  total: "'All sites'",
  day: "to_char(to_timestamp(o.at/1000.0) AT TIME ZONE 'UTC','YYYY-MM-DD')",
  hour: "to_char(to_timestamp(o.at/1000.0) AT TIME ZONE 'UTC','HH24')",
  site: "o.site_id",
  auth: "o.site_id",
  page: "o.site_id||':'||coalesce(o.file_id,'Unknown')",
  version: "o.site_id||':'||o.version",
  target: "o.site_id||':'||o.version||':'||coalesce(o.file_id,'')||':'||o.target",
  browser: "o.browser",
  device: "o.device",
  platform: "o.platform",
  country: "o.country",
  region: "o.country||' · '||o.region",
  city: "o.country||' · '||o.city",
  language: "o.language",
  viewport: "o.viewport",
  source: "o.source",
  visitor: "o.reader",
  browserId: "o.browser_id",
  session: "o.session",
  timeline: "o.id",
};
const path = "coalesce((SELECT f.path FROM files f WHERE f.id=o.file_id),'')";
const labels: Partial<typeof keys> = {
  site: "s.name",
  auth: "s.name",
  page: `s.name||' · v'||o.version||' /'||${path}`,
  version: "s.name||' · v'||o.version",
  target: `s.name||' · v'||o.version||' /'||${path}||' · '||o.target`,
  timeline: `s.name||CASE WHEN o.file_id IS NULL THEN '' ELSE ' /'||${
    path
  } END||' · '||CASE o.kind WHEN 'auth' THEN 'Sign-in attempt' WHEN 'click' THEN o.target ELSE 'View' END||' · '||o.browser`,
  session: "s.name||' · '||o.browser||' · '||o.platform",
  browserId: "s.name||' · '||o.device||' · '||o.browser||' · '||o.platform",
};

function orderField(groupBy: Filters["group"]): string {
  if (groupBy === "day" || groupBy === "hour") return "0";
  if (["visitor", "timeline", "session", "browserId"].includes(groupBy)) return '"lastAt"';
  if (groupBy === "target") return "clicks";
  return groupBy === "auth" ? "attempts" : "views";
}
function reportConditions(filters: Filters, params: (string | number)[], at: number): string[] {
  const { group: groupBy, visitor, site, folder, session } = filters;
  const where = [
    "o.workspace_id=?",
    "o.at>=?",
    "o.at<=?",
    "s.status='active'",
    "NOT EXISTS (SELECT 1 FROM folders f WHERE f.id=s.folder_id AND f.personal=1 AND f.owner_id<>?)",
  ];

  function addFilter(column: string, value?: string): void {
    if (value) {
      where.push(`${column}=?`);
      params.push(value);
    }
  }
  addFilter("o.site_id", site);
  addFilter("s.folder_id", folder);
  addFilter("o.reader", visitor?.toLowerCase());
  addFilter("o.session", session);
  if (groupBy === "visitor") where.push("o.reader IS NOT NULL");
  if (groupBy === "visitor" || visitor) {
    where.push("(o.kind!='auth' OR o.verified<=?)");
    params.push(at);
  }
  if (groupBy === "browserId" || groupBy === "session") where.push("o.session IS NOT NULL");
  if (groupBy === "auth") where.push("o.kind='auth'");
  if (groupBy === "page") where.push("o.kind!='auth'");
  if (groupBy === "target") where.push("o.kind='click'");

  return where;
}
/** Query report groups using fixed SQL expressions and bound filters for the selected time window. */

export async function reportRows(
  db: Pool,
  filters: Filters,
  {
    workspaceId,
    userId,
    at,
    start,
    limit,
    resume,
    geo,
  }: {
    workspaceId: string;
    userId: string;
    at: number;
    start: number;
    limit: number;
    resume: z.infer<typeof rankCursor> | null;
    geo: boolean;
  },
): Promise<Summary[]> {
  const groupBy = filters.group;
  const rank = orderField(groupBy);
  const params: (number | string)[] = [at, at, at, at, at, workspaceId, start, at, userId];

  const where = reportConditions(filters, params, at);
  if (resume) params.push(resume.rank, resume.rank, resume.key);
  params.push(limit + 1);
  // SQL identifiers are fixed above. Filter values and cursor keys are always bound, never interpolated.
  const statement = `WITH grouped AS (
   SELECT coalesce(${keys[groupBy]},'Unknown') AS key,coalesce(min(${labels[groupBy] ?? keys[groupBy]}),'Unknown') AS label,
    count(*) FILTER (WHERE o.kind='view') views,count(*) FILTER (WHERE o.kind='view' AND o.known=1) "verifiedViews",count(DISTINCT o.session) sessions,
    count(*) FILTER (WHERE o.kind='click') clicks,
    sum(CASE WHEN o.kind='view' AND EXISTS(SELECT 1 FROM observations k WHERE k.view_id=o.id AND k.kind='click' AND k.at<=?) THEN 1 ELSE 0 END) "clickedViews",
    count(*) FILTER (WHERE o.kind='auth') attempts,count(CASE WHEN o.verified<=? THEN 1 END) successes,
    sum(CASE WHEN o.verified<=? AND NOT EXISTS(SELECT 1 FROM observations v WHERE v.challenge=o.id AND v.site_id=o.site_id AND v.at<=? AND v.at>=o.verified AND v.at<o.verified+1800000) THEN 1 ELSE 0 END) "withoutView",
    min(o.at) "firstAt",max(o.at) "lastAt",min(CASE WHEN o.kind='view' THEN o.at END) "firstView",max(CASE WHEN o.verified<=? THEN o.verified END) "verifiedAt"
   FROM observations o JOIN sites s ON s.id=o.site_id AND s.workspace_id=o.workspace_id
   WHERE ${where.join(" AND ")} GROUP BY 1 ${geo ? "HAVING count(DISTINCT o.session)>=10" : ""}
  ), ranked AS (SELECT *, ${rank} AS rank FROM grouped)
  SELECT * FROM ranked ${resume ? "WHERE rank<? OR (rank=? AND key>?)" : ""} ORDER BY rank DESC,key LIMIT ?`;
  const { rows: results } = await db.query<Summary>(parameters(statement), [...params]);

  return results;
}
