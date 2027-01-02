import type { OpenAPIHono } from "@hono/zod-openapi";

import { listVisitors, getVisitor } from "../contracts/visitors";
import { notFound } from "../helpers/errors";
import { requireRow } from "../helpers/require-row";
import { requireWsAdmin } from "../services/workspaces";
import type { AppEnv } from "../types";
import { pageRef } from "./page-ref";
import { registerVisitorComments } from "./visitor-comments";
import { visitorDetails } from "./visitor-details";
import { visitorProfile } from "./visitor-profile";
import type { PageReference } from "./visitor-profile";
import { visitorRows } from "./visitor-rows";

function registerVisitorList(api: OpenAPIHono<AppEnv>): void {
  api.openapi(listVisitors, async (c) => {
    const { ws: ref } = c.req.valid("param");
    const { status = "all", q: query, site } = c.req.valid("query");
    const { workspace } = await requireWsAdmin(c, ref);
    const { rows: all, pagesViewed } = await visitorRows(c.get("db"), c.env, {
      workspaceId: workspace.id,
      actor: c.get("user"),
      workspaceLabel: workspace.workspaceSubdomain,
      site,
    });
    const stats = {
      active: all.filter((v) => v.status === "active").length,
      invited: all.filter((v) => v.status === "invited").length,
      pagesViewed,
      views: all.reduce((n, v) => n + v.views, 0),
    };
    const needle = query?.toLowerCase();
    const visitors = all
      .filter((v) => status === "all" || v.status === status)
      .filter(
        (v) => !needle || v.email.includes(needle) || (v.name ?? "").toLowerCase().includes(needle),
      )
      .toSorted(
        (left, right) =>
          (right.lastSeenAt ?? "").localeCompare(left.lastSeenAt ?? "") ||
          left.email.localeCompare(right.email),
      );
    return c.json({ stats, visitors }, 200);
  });
}

function registerVisitorDetail(api: OpenAPIHono<AppEnv>): void {
  api.openapi(getVisitor, async (c) => {
    const { ws: ref, email } = c.req.valid("param");
    const { site } = c.req.valid("query");
    const db = c.get("db");
    const { workspace } = await requireWsAdmin(c, ref);
    const actor = c.get("user");
    const workspaceId = workspace.id;
    const label = workspace.workspaceSubdomain;
    const [{ rows, byId }, details] = await Promise.all([
      visitorRows(db, c.env, { workspaceId, actor, workspaceLabel: label, site }),
      visitorDetails(db, email, { workspaceId, userId: actor.id, site }),
    ]);
    const visitor = rows.find((v) => v.email === email);
    if (!visitor) throw notFound("No such visitor");
    const page = (id: string): PageReference => pageRef(c.env, requireRow(byId.get(id)), label);
    return c.json({ visitor, ...visitorProfile(visitor, details, page) }, 200);
  });
}

/** Register the visitor list and individual activity details. */
export function registerVisitors(api: OpenAPIHono<AppEnv>): void {
  registerVisitorList(api);
  registerVisitorDetail(api);
  registerVisitorComments(api);
}
