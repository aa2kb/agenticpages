import type { OpenAPIHono } from "@hono/zod-openapi";

import { parameters } from "../helpers/db";
import { badRequest, HttpError } from "../helpers/errors";
import { sha256Hex, signToken, verifyToken } from "../helpers/hash";
import { defineOp, jsonResponse, z } from "../helpers/openapi";
import { requireWsAdmin, wsParam } from "../services/workspaces";
import type { AppEnv } from "../types";

const groups = [
  "total",
  "day",
  "hour",
  "site",
  "auth",
  "page",
  "version",
  "target",
  "browser",
  "device",
  "platform",
  "country",
  "region",
  "city",
  "language",
  "viewport",
  "source",
  "visitor",
  "session",
  "browserId",
  "timeline",
] as const;
const query = z.object({
  group: z.enum(groups).default("day"),
  days: z.enum(["7", "30", "90"]).default("30"),
  site: z.string().min(1).max(64).optional(),
  folder: z.string().min(1).max(64).optional(),
  visitor: z.string().trim().min(3).max(320).optional(),
  session: z
    .string()
    .max(24)
    .regex(/^[a-f0-9]{24}$/)
    .optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().min(1).max(4096).optional(),
});
const row = z.object({
  key: z.string(),
  label: z.string(),
  views: z.number(),
  verifiedViews: z.number(),
  sessions: z.number(),
  clicks: z.number(),
  clickedViews: z.number(),
  attempts: z.number(),
  successes: z.number(),
  withoutView: z.number(),
  firstAt: z.number(),
  lastAt: z.number(),
  firstView: z.number().nullable(),
  verifiedAt: z.number().nullable(),
  clickRate: z.number().nullable(),
  signInRate: z.number().nullable(),
});
const report = defineOp({
  method: "get",
  path: "/api/workspaces/{ws}/reports",
  operationId: "getVisitorReport",
  summary: "Detailed views, clicks and protected sign-ins",
  description:
    "Workspace admins. UTC days including today. Identifiable reports cover up to 30 days. Rates are percentages, null with no denominator. Resume with nextCursor and the same filters.",
  tags: ["Insights"],
  access: "user",
  cli: "analytics report",
  cliExample: "agenticpages analytics report --group site --days 30",
  request: { params: wsParam, query },
  responses: {
    200: jsonResponse(
      z.object({
        enabled: z.boolean(),
        days: z.number(),
        asOf: z.number(),
        items: z.array(row),
        nextCursor: z.string().nullable(),
      }),
    ),
  },
});

type Cursor = { t: string; scope: string; at: number; rank: number; key: string; exp: number };
type Summary = Omit<z.infer<typeof row>, "clickRate" | "signInRate"> & { rank: number };
const rate = (n: number, d: number) => (d ? Math.round((1000 * n) / d) / 10 : null);

export function registerReports(api: OpenAPIHono<AppEnv>) {
  api.openapi(report, async (c) => {
    const { workspace: w } = await requireWsAdmin(c, c.req.valid("param").ws);
    const { cursor, limit, ...q } = c.req.valid("query");
    const { group: g, site, folder, visitor, session } = q;
    const detail =
      visitor ||
      session ||
      ["visitor", "timeline", "browserId", "session", "city", "region"].includes(g);
    const geo = ["city", "region"].includes(g);
    if ((geo || g === "country") && (visitor || session)) {
      throw badRequest("Location details are available for groups only");
    }
    const days = Math.min(Number(q.days), detail ? 30 : 90);
    const secret = c.env.TOKEN_ENCRYPTION_KEY;
    if (!secret) throw new HttpError(503, "not_configured", "Reporting is unavailable");
    const scope = await sha256Hex(JSON.stringify([w.id, c.get("user").id, q]));
    const resume = cursor ? await verifyToken<Cursor>(secret, cursor) : null;
    if (cursor && (!resume || resume.t !== "reports" || resume.scope !== scope)) {
      throw badRequest("Expired or mismatched report cursor");
    }
    const at = resume?.at ?? Date.now();
    const start = (Math.floor(at / 86_400_000) + 1 - days) * 86_400_000;
    const params: (number | string)[] = [at, at, at, at, at, w.id, start, at];
    const where = [
      "o.workspace_id=?",
      "o.at>=?",
      "o.at<=?",
      "s.status='active'",
      "NOT EXISTS (SELECT 1 FROM folders f WHERE f.id=s.folder_id AND f.personal=1 AND f.owner_id<>?)",
    ];
    params.push(c.get("user").id);
    function add(column: string, value?: string) {
      if (value) {
        where.push(`${column}=?`);
        params.push(value);
      }
    }
    add("o.site_id", site);
    add("s.folder_id", folder);
    add("o.reader", visitor?.toLowerCase());
    add("o.session", session);
    if (g === "visitor") where.push("o.reader IS NOT NULL");
    if (g === "visitor" || visitor) {
      where.push("(o.kind!='auth' OR o.verified<=?)");
      params.push(at);
    }
    if (g === "browserId" || g === "session") where.push("o.session IS NOT NULL");
    if (g === "auth") where.push("o.kind='auth'");
    if (g === "page") where.push("o.kind!='auth'");
    if (g === "target") where.push("o.kind='click'");
    const keys: Record<typeof g, string> = {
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
    const rank =
      g === "day" || g === "hour"
        ? "0"
        : ["visitor", "timeline", "session", "browserId"].includes(g)
          ? '"lastAt"'
          : g === "target"
            ? "clicks"
            : g === "auth"
              ? "attempts"
              : "views";
    if (resume) params.push(resume.rank, resume.rank, resume.key);
    params.push(limit + 1);
    // SQL identifiers are fixed above. Filter values and cursor keys are always bound, never interpolated.
    const statement = `WITH grouped AS (
   SELECT coalesce(${keys[g]},'Unknown') AS key,coalesce(min(${labels[g] ?? keys[g]}),'Unknown') AS label,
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
    const { rows: results } = await c.env.DB.query<Summary>(parameters(statement), [...params]);
    const more = results.length > limit;
    if (more) results.pop();
    const last = results.at(-1);
    const nextCursor =
      more && last
        ? await signToken(secret, {
            t: "reports",
            scope,
            at,
            rank: last.rank,
            key: last.key,
            exp: at + 900_000,
          })
        : null;
    const items = results.map(({ rank: _rank, ...r }) => ({
      ...r,
      ...(geo ? { firstAt: start, lastAt: at, firstView: null, verifiedAt: null } : {}),
      clickRate: rate(r.clickedViews, r.views),
      signInRate: rate(r.successes, r.attempts),
    }));
    c.header("cache-control", "private, no-store");
    return c.json(
      { enabled: w.analyticsEnabled && w.detailedAnalytics, days, asOf: at, items, nextCursor },
      200,
    );
  });
}
