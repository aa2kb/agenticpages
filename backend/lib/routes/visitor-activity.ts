import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Pool } from "pg";

import { siteDevices, visitorTimeline, workspaceDevices } from "../contracts/visitor-activity";
import { parameters } from "../helpers/db";
import { badRequest, HttpError, notFound } from "../helpers/errors";
import { sha256Hex, signToken, verifyToken } from "../helpers/hash";
import type { z } from "../helpers/openapi";
import { timelineCursor } from "../helpers/token-claims";
import { requirePage } from "../services/sites";
import { requireWsAdmin } from "../services/workspaces";
import type { AppEnv } from "../types";
import { breakdown } from "./device-breakdown";
import { history } from "./visitor-history";

const day = 86_400_000;
const since = (at: number, days: number): number => (Math.floor(at / day) + 1 - days) * day;

type Scope = { sql: string; args: string[] };

const CURSOR_MS = 900_000;
function workspaceScope(
  workspace: string,
  actor: string,
  { site, kind }: { site?: string | undefined; kind?: string | undefined } = {},
): Scope {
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
  db: Pool,
  scope: Scope,
  { workspace, visitor }: { workspace: string; visitor: string },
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

async function checkSelection(
  db: Pool,
  { workspace, actor }: { workspace: { id: string }; actor: string },
  query: { site?: string | undefined; visitor?: string | undefined },
): Promise<{ analytics_enabled: number } | null> {
  const [page] = await Promise.all([
    query.site
      ? db
          .query<{ analytics_enabled: number }>(
            parameters(workspaceScope(workspace.id, actor, { site: query.site }).sql),
            [workspace.id, actor, query.site],
          )
          .then((r) => r.rows[0])
      : null,
    query.visitor
      ? requireVisitor(db, workspaceScope(workspace.id, actor), {
          workspace: workspace.id,
          visitor: query.visitor,
        })
      : null,
  ]);
  if (query.site && !page) throw notFound("No such site");

  return page ?? null;
}
function registerWorkspaceDevices(api: OpenAPIHono<AppEnv>): void {
  api.openapi(workspaceDevices, async (c) => {
    const { workspace } = await requireWsAdmin(c, c.req.valid("param").ws);
    const query = c.req.valid("query");
    const actor = c.get("user").id;
    const db = c.env.DB;
    const scope = workspaceScope(workspace.id, actor, query);
    const measured =
      (query.source ??
        (workspace.detailedAnalytics && workspace.analyticsEnabled ? "measured" : "viewer")) ===
      "measured";
    const page = await checkSelection(db, { workspace, actor }, query);
    const enabled =
      workspace.analyticsEnabled &&
      (!measured || workspace.detailedAnalytics) &&
      (!page || Boolean(page.analytics_enabled));
    const days = Math.min(Number(query.days), query.visitor ? 30 : 90);
    c.header("cache-control", "private, no-store");
    return c.json(
      await breakdown(db, scope, {
        days,
        enabled,
        measuredWorkspace: measured ? workspace.id : undefined,
        visitor: query.visitor,
      }),
      200,
    );
  });
}

async function timelinePosition(
  secret: string,
  cursor: string | undefined,
  scope: string,
): Promise<z.infer<typeof timelineCursor> | null> {
  const resume = cursor ? await verifyToken(secret, cursor, timelineCursor) : null;
  if (cursor && (resume?.t !== "visitor-timeline" || resume.scope !== scope)) {
    throw badRequest("Expired or mismatched timeline cursor");
  }

  return resume;
}
function registerTimeline(api: OpenAPIHono<AppEnv>): void {
  api.openapi(visitorTimeline, async (c) => {
    const { ws, email: visitor } = c.req.valid("param");
    const { workspace } = await requireWsAdmin(c, ws);
    const { limit, cursor, ...query } = c.req.valid("query");
    const actor = c.get("user").id;
    const db = c.env.DB;
    const secret = c.env.TOKEN_ENCRYPTION_KEY;
    if (!secret) throw new HttpError(503, "not_configured", "Timeline unavailable");
    const scope = await sha256Hex(JSON.stringify([workspace.id, actor, visitor, query]));
    const resume = await timelinePosition(secret, cursor, scope);
    const selected = workspaceScope(workspace.id, actor, { site: query.site });
    await requireVisitor(db, selected, { workspace: workspace.id, visitor });
    const asOf = resume?.asOf ?? Date.now();
    const days = Number(query.days);
    const items = await history(db, selected, {
      workspace: workspace.id,
      visitor,
      from: since(asOf, days),
      at: asOf,
      limit,
      resume,
    });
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
            exp: asOf + CURSOR_MS,
          })
        : null;
    c.header("cache-control", "private, no-store");
    return c.json({ days, asOf, items, nextCursor }, 200);
  });
}

/** Register workspace visitor activity queries. */
export function registerVisitorActivity(api: OpenAPIHono<AppEnv>): void {
  api.openapi(siteDevices, async (c) => {
    const { site, workspace } = await requirePage(c, c.req.valid("param").id, "edit");
    const scope = { sql: "SELECT id FROM sites WHERE id=? AND status='active'", args: [site.id] };
    c.header("cache-control", "private, no-store");
    return c.json(
      await breakdown(
        c.env.DB,
        scope,

        {
          days: Number(c.req.valid("query").days),
          enabled: site.analyticsEnabled && (workspace?.analyticsEnabled ?? true),
        },
      ),
      200,
    );
  });

  registerWorkspaceDevices(api);
  registerTimeline(api);
}
