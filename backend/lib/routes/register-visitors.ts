import type { OpenAPIHono } from "@hono/zod-openapi";

import type { pageVisits } from "../../db/schema";
import { listVisitors, getVisitor } from "../contracts/visitors";
import { notFound } from "../helpers/errors";
import { requireRow } from "../helpers/require-row";
import { requireWsAdmin } from "../services/workspaces";
import type { AppEnv } from "../types";
import { pageRef } from "./page-ref";
import { visitorDetails } from "./visitor-details";
import { visitorRows } from "./visitor-rows";

type Visit = typeof pageVisits.$inferSelect;
function visitSummary(visit: Visit | undefined): {
  views: number;
  firstAt: string | null;
  lastAt: string | null;
} {
  return {
    views: visit?.views ?? 0,
    firstAt: visit?.firstAt.toISOString() ?? null,
    lastAt: visit?.lastAt.toISOString() ?? null,
  };
}
function registerVisitorList(api: OpenAPIHono<AppEnv>): void {
  api.openapi(listVisitors, async (c) => {
    const { ws: ref } = c.req.valid("param");
    const { status = "all", q: query } = c.req.valid("query");
    const { workspace } = await requireWsAdmin(c, ref);
    const { rows: all, pagesViewed } = await visitorRows(c.get("db"), c.env, {
      workspaceId: workspace.id,
      actor: c.get("user"),
      workspaceLabel: workspace.workspaceSubdomain,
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
    const { ws: ref, email: raw } = c.req.valid("param");
    const email = raw.toLowerCase();
    const db = c.get("db");
    const { workspace } = await requireWsAdmin(c, ref);
    const { rows, byId } = await visitorRows(db, c.env, {
      workspaceId: workspace.id,
      actor: c.get("user"),
      workspaceLabel: workspace.workspaceSubdomain,
    });
    const visitor = rows.find((v) => v.email === email);
    if (!visitor) throw notFound("No such visitor");
    const { visits, shares, cms } = await visitorDetails(db, email, {
      workspaceId: workspace.id,
      userId: c.get("user").id,
    });
    const siteIds = new Set([
      ...visits.map((v) => v.siteId),
      ...shares.map((s) => s.siteId),
      ...cms.map((m) => m.siteId),
    ]);
    const invited = new Map(shares.map((s) => [s.siteId, s]));
    const out = [...siteIds]
      .filter((id) => byId.has(id))
      .map((id) => {
        const visit = visits.find((x) => x.siteId === id);
        return {
          page: pageRef(c.env, requireRow(byId.get(id)), workspace.workspaceSubdomain),
          ...visitSummary(visit),
          comments: cms.filter((m) => m.siteId === id).length,
          role: invited.get(id)?.role ?? null,
          invitedAt: invited.get(id)?.createdAt.toISOString() ?? null,
          invited: invited.has(id),
        };
      })
      .toSorted((a, b) => (b.lastAt ?? "").localeCompare(a.lastAt ?? ""));
    const recentComments = cms
      .filter((m) => byId.has(m.siteId))
      .slice(0, 10)
      .map((comment) => ({
        id: comment.id,
        page: pageRef(c.env, requireRow(byId.get(comment.siteId)), workspace.workspaceSubdomain),
        body: comment.body,
        createdAt: comment.createdAt.toISOString(),
      }));
    return c.json({ visitor, pages: out, recentComments }, 200);
  });
}

/** Register the visitor list and individual activity details. */
export function registerVisitors(api: OpenAPIHono<AppEnv>): void {
  registerVisitorList(api);
  registerVisitorDetail(api);
}
