import type { OpenAPIHono } from "@hono/zod-openapi";

import { parameters } from "../helpers/db";
import { badRequest, HttpError, notFound } from "../helpers/errors";
import { sha256Hex, signToken, verifyToken } from "../helpers/hash";
import { defineOp, idParam, jsonResponse, z } from "../helpers/openapi";
import { timelineCursor } from "../helpers/token-claims";
import { requirePage } from "../services/sites";
import { requireWsAdmin, wsParam } from "../services/workspaces";
import type { AppEnv } from "../types";

const day = 86_400_000;
const date = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
const since = (at: number, days: number): number => (Math.floor(at / day) + 1 - days) * day;
const devices = ["Desktop", "Mobile", "Tablet", "Unknown"] as const;
const period = z.enum(["7", "30", "90"]).default("30");
const source = z.enum(["viewer", "measured"]);
const siteFilter = z.string().min(1).max(64).optional();
const email = z.string().trim().min(3).max(320).toLowerCase();
const deviceResult = z.object({
  source,
  enabled: z.boolean(),
  days: z.number(),
  items: z.array(
    z.object({
      device: z.enum(devices),
      views: z.number(),
      clicks: z.number().nullable(),
      sessions: z.number().nullable(),
    }),
  ),
});
const workspaceDevices = defineOp({
  method: "get",
  path: "/api/workspaces/{ws}/devices",
  operationId: "getWorkspaceDevices",
  summary: "Device breakdown for a workspace, site type or visitor",
  description:
    "Admins only. UTC days including today. Defaults to the dashboard source. Viewer opens have no session or click measurement. Visitor detail covers at most 30 days.",
  tags: ["Insights"],
  access: "user",
  cli: "analytics devices",
  cliExample: "agenticpages analytics devices --days 30 --source viewer",
  request: {
    params: wsParam,
    query: z.object({
      days: period,
      source: source.optional(),
      kind: z.enum(["page", "presentation", "website", "app"]).optional(),
      site: siteFilter,
      visitor: email.optional(),
    }),
  },
  responses: { 200: jsonResponse(deviceResult) },
});
const siteDevices = defineOp({
  method: "get",
  path: "/api/sites/{id}/devices",
  operationId: "getPageDevices",
  summary: "Viewer opens by device for one page",
  description: "Editors and managers. Same UTC period and source as page statistics.",
  tags: ["Insights"],
  access: "user",
  cli: "sites devices",
  cliExample: "agenticpages sites devices q3-review --days 7",
  request: { params: z.object({ id: idParam("id") }), query: z.object({ days: period }) },
  responses: { 200: jsonResponse(deviceResult) },
});
const event = z.object({
  id: z.string(),
  at: z.number(),
  type: z.enum([
    "invited",
    "email_sent",
    "email_open",
    "link_open",
    "viewer_open",
    "sign_in",
    "view",
    "click",
    "comment",
    "reply",
  ]),
  siteId: z.string(),
  siteName: z.string(),
  device: z.string().nullable(),
  browser: z.string().nullable(),
  platform: z.string().nullable(),
  path: z.string().nullable(),
  target: z.string().nullable(),
  version: z.number().nullable(),
  commentId: z.string().nullable(),
});
const visitorTimeline = defineOp({
  method: "get",
  path: "/api/workspaces/{ws}/visitors/{email}/timeline",
  operationId: "getVisitorTimeline",
  summary: "One external visitor’s invitation and reading history",
  description:
    "Owners and admins. Newest first, UTC milliseconds. email_sent means provider acceptance, email_open is the first image request (possibly automated), link_open is successful redemption. Viewer opens and measured views are independent. Use nextCursor with the same filters.",
  tags: ["Insights"],
  access: "user",
  cli: "visitors timeline",
  cliExample: "agenticpages visitors timeline ana@client.com --days 30",
  request: {
    params: wsParam.extend({
      email: email.openapi({ param: { name: "email", in: "path" }, example: "ana@client.com" }),
    }),
    query: z.object({
      days: z.enum(["7", "30"]).default("30"),
      site: siteFilter,
      limit: z.coerce.number().int().min(1).max(100).default(25),
      cursor: z.string().min(1).max(4096).optional(),
    }),
  },
  responses: {
    200: jsonResponse(
      z.object({
        days: z.number(),
        asOf: z.number(),
        items: z.array(event),
        nextCursor: z.string().nullable(),
      }),
    ),
  },
});

type Scope = { sql: string; args: string[] };
function workspaceScope(workspace: string, actor: string, site?: string, kind?: string): Scope {
  return {
    sql: `SELECT id,name,analytics_enabled FROM sites WHERE workspace_id=? AND status='active'
      AND NOT EXISTS (SELECT 1 FROM folders f WHERE f.id=sites.folder_id AND f.personal=1 AND f.owner_id<>?)${
        site ? " AND id=?" : ""
      }${kind ? " AND kind=?" : ""}`,
    args: [workspace, actor, ...(site ? [site] : []), ...(kind ? [kind] : [])],
  };
}

// Use the same people as Visitors, including unopened shares. Never expose a teammate's history.
async function requireVisitor(
  db: import("pg").Pool,
  scope: Scope,
  workspace: string,
  visitor: string,
): Promise<void> {
  const found = await db.query(
    parameters(`WITH chosen AS (${scope.sql})
    SELECT 1 FROM chosen s WHERE NOT EXISTS (
      SELECT 1 FROM workspace_members WHERE workspace_id=? AND lower(email)=?)
    AND (EXISTS (SELECT 1 FROM site_shares WHERE site_id=s.id AND email=?)
      OR EXISTS (SELECT 1 FROM page_visits WHERE site_id=s.id AND email=?)
      OR EXISTS (SELECT 1 FROM comments WHERE site_id=s.id AND lower(author_email)=? AND deleted_at IS NULL AND internal=0))
    LIMIT 1`),
    [...scope.args, workspace, visitor, visitor, visitor, visitor],
  );
  if (found.rows.length === 0) throw notFound("No such visitor");
}

type DeviceResult = z.infer<typeof deviceResult>;
type Counts = DeviceResult["items"][number];
async function breakdown(
  db: import("pg").Pool,
  scope: Scope,
  days: number,
  enabled: boolean,
  measuredWorkspace?: string,
  visitor?: string,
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

type Event = z.infer<typeof event>;

// Prefixes give events a deterministic order even if two actions have the same millisecond.
// Never join on user-supplied URLs. File paths come only from the measured version.
async function history(
  db: import("pg").Pool,
  scope: Scope,
  workspace: string,
  visitor: string,
  from: number,
  at: number,
  limit: number,
  resume: z.infer<typeof timelineCursor> | null,
) {
  // Drive message lookups from the visitor’s few shares. Reuse this set across the three mail stages.
  const query = `WITH chosen AS (${scope.sql}),
    shares AS MATERIALIZED (SELECT sh.id,sh.site_id,sh.created_at FROM site_shares sh JOIN chosen s ON s.id=sh.site_id WHERE sh.email=?),
    mail AS MATERIALIZED (SELECT m.id,sh.site_id,m.sent_at,CASE WHEN m.opened_at IS NOT NULL THEN greatest(m.sent_at,m.opened_at) END opened_at,m.linked_at,m.device
             FROM shares sh JOIN invite_messages m ON m.share_id=sh.id WHERE m.sent_at IS NOT NULL),
    invitations(id,at,type,"siteId",device) AS MATERIALIZED (
      SELECT '0:'||id,created_at,'invited',site_id,NULL FROM shares
      UNION ALL SELECT '1:'||id,sent_at,'email_sent',site_id,NULL FROM mail
      UNION ALL SELECT '2:'||id,opened_at,'email_open',site_id,NULL FROM mail WHERE opened_at IS NOT NULL
      UNION ALL SELECT '3:'||id,linked_at,'link_open',site_id,device FROM mail WHERE linked_at IS NOT NULL
    ),
    events(id,at,type,"siteId",device,browser,platform,path,target,version,"commentId") AS (
      SELECT id,at,type,"siteId",device,NULL,NULL,NULL,NULL,NULL,NULL FROM invitations
      UNION ALL SELECT '5:'||r.id,r.at,'viewer_open',r.site_id,r.device,r.browser,r.platform,NULL,NULL,r.version,NULL
        FROM chosen s JOIN reader_opens r ON r.site_id=s.id WHERE r.reader=? AND r.at BETWEEN ? AND ?
      UNION ALL SELECT (CASE o.kind WHEN 'auth' THEN '4:' WHEN 'view' THEN '6:' ELSE '7:' END)||o.id,
        CASE WHEN o.kind='auth' THEN o.verified ELSE o.at END,CASE WHEN o.kind='auth' THEN 'sign_in' ELSE o.kind END,
        o.site_id,o.device,o.browser,o.platform,
        (SELECT f.path FROM files f JOIN versions v ON v.id=f.version_id WHERE f.id=o.file_id AND v.site_id=o.site_id AND v.version=o.version),
        o.target,o.version,NULL FROM observations o JOIN chosen s ON s.id=o.site_id
        WHERE o.workspace_id=? AND o.reader=? AND o.at BETWEEN ? AND ?
      UNION ALL SELECT '8:'||c.id,c.created_at,CASE WHEN c.parent_id IS NULL THEN 'comment' ELSE 'reply' END,
        c.site_id,NULL,NULL,NULL,c.path,NULL,NULL,c.id FROM comments c JOIN chosen s ON s.id=c.site_id
        WHERE lower(c.author_email)=? AND c.deleted_at IS NULL AND c.internal=0 AND c.created_at BETWEEN ? AND ?
    )
    SELECT e.*,s.name "siteName" FROM events e JOIN chosen s ON s.id=e."siteId" WHERE e.at BETWEEN ? AND ?
      ${resume ? "AND (e.at < ? OR (e.at = ? AND e.id < ?))" : ""}
      ORDER BY e.at DESC,e.id DESC LIMIT ?`;
  const { rows: results } = await db.query<Event>(parameters(query), [
    ...scope.args,
    visitor,
    visitor,
    from,
    at,
    workspace,
    visitor,
    from - 600_000,
    at,
    visitor,
    from,
    at,
    from,
    at,
    ...(resume ? [resume.at, resume.at, resume.id] : []),
    limit + 1,
  ]);
  return results;
}

export function registerVisitorActivity(api: OpenAPIHono<AppEnv>): void {
  api.openapi(siteDevices, async (c) => {
    const { site, workspace } = await requirePage(c, c.req.valid("param").id, "edit");
    const scope = { sql: "SELECT id FROM sites WHERE id=? AND status='active'", args: [site.id] };
    c.header("cache-control", "private, no-store");
    return c.json(
      await breakdown(
        c.env.DB,
        scope,
        Number(c.req.valid("query").days),
        site.analyticsEnabled && (workspace?.analyticsEnabled ?? true),
      ),
      200,
    );
  });
  api.openapi(workspaceDevices, async (c) => {
    const { workspace: w } = await requireWsAdmin(c, c.req.valid("param").ws);
    const q = c.req.valid("query");
    const actor = c.get("user").id;
    const db = c.env.DB;
    const scope = workspaceScope(w.id, actor, q.site, q.kind);
    const measured =
      (q.source ?? (w.detailedAnalytics && w.analyticsEnabled ? "measured" : "viewer")) ===
      "measured";
    const [page] = await Promise.all([
      q.site
        ? db
            .query<{ analytics_enabled: number }>(
              parameters(workspaceScope(w.id, actor, q.site).sql),
              [w.id, actor, q.site],
            )
            .then((r) => r.rows[0])
        : null,
      q.visitor ? requireVisitor(db, workspaceScope(w.id, actor), w.id, q.visitor) : null,
    ]);
    if (q.site && !page) throw notFound("No such site");
    const enabled =
      w.analyticsEnabled &&
      (!measured || w.detailedAnalytics) &&
      (!page || Boolean(page.analytics_enabled));
    const days = Math.min(Number(q.days), q.visitor ? 30 : 90);
    c.header("cache-control", "private, no-store");
    return c.json(
      await breakdown(db, scope, days, enabled, measured ? w.id : undefined, q.visitor),
      200,
    );
  });
  api.openapi(visitorTimeline, async (c) => {
    const { ws, email: visitor } = c.req.valid("param");
    const { workspace: w } = await requireWsAdmin(c, ws);
    const { limit, cursor, ...q } = c.req.valid("query");
    const actor = c.get("user").id;
    const db = c.env.DB;
    const secret = c.env.TOKEN_ENCRYPTION_KEY;
    if (!secret) throw new HttpError(503, "not_configured", "Timeline unavailable");
    const scope = await sha256Hex(JSON.stringify([w.id, actor, visitor, q]));
    const resume = cursor ? await verifyToken(secret, cursor, timelineCursor) : null;
    if (cursor && (!resume || resume.t !== "visitor-timeline" || resume.scope !== scope)) {
      throw badRequest("Expired or mismatched timeline cursor");
    }
    const selected = workspaceScope(w.id, actor, q.site);
    await requireVisitor(db, selected, w.id, visitor);
    const asOf = resume?.asOf ?? Date.now();
    const days = Number(q.days);
    const items = await history(
      db,
      selected,
      w.id,
      visitor,
      since(asOf, days),
      asOf,
      limit,
      resume,
    );
    const more = items.length > limit;
    if (more) items.pop();
    const last = items.at(-1);
    const nextCursor =
      more && last
        ? await signToken(secret, {
            t: "visitor-timeline",
            scope,
            asOf,
            at: last.at,
            id: last.id,
            exp: asOf + 900_000,
          })
        : null;
    c.header("cache-control", "private, no-store");
    return c.json({ days, asOf, items, nextCursor }, 200);
  });
}
