import type { OpenAPIHono } from "@hono/zod-openapi";

import { siteDevices, visitorTimeline, workspaceDevices } from "../contracts/visitor-activity";
import { badRequest, HttpError } from "../helpers/errors";
import { sha256Hex, signToken, verifyToken } from "../helpers/hash";
import type { z } from "../helpers/openapi";
import { timelineCursor } from "../helpers/token-claims";
import { requirePage } from "../services/sites";
import { requireWsAdmin } from "../services/workspaces";
import type { AppEnv } from "../types";
import { checkSelection } from "./check-selection";
import { breakdown } from "./device-breakdown";
import { requireVisitor } from "./require-visitor";
import { history } from "./visitor-history";
import { workspaceScope } from "./workspace-scope";

const day = 86_400_000;
const since = (at: number, days: number): number => (Math.floor(at / day) + 1 - days) * day;

const CURSOR_MS = 900_000;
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
