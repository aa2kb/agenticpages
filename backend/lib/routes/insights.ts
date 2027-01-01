import type { OpenAPIHono } from "@hono/zod-openapi";
/**
 * Workspace insights for admins: Visitors (people outside the team who were invited to, opened or commented on
 * pages) and Analytics (views, readers, people and comments). Plus one page's numbers for its editors.
 * Views come from the page viewer (lib/routes/viewer.ts). See docs/features/team-workspaces.md.
 */
import {
  and,
  count,
  countDistinct,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  lt,
  or,
  sql,
} from "drizzle-orm";

import {
  comments,
  pageViewDays,
  pageVisits,
  readers,
  siteShares,
  sites,
  users,
  workspaceMembers,
} from "../../db/schema";
import type { Site } from "../../db/schema";
import type { Db } from "../helpers/db";
import { distinct } from "../helpers/distinct";
import { badRequest, HttpError, notFound } from "../helpers/errors";
import { decryptText, encryptText } from "../helpers/hash";
import { defineOp, idParam, jsonResponse, z } from "../helpers/openapi";
import { readersCursor } from "../services/readers-cursor";
import { requirePage } from "../services/sites";
import { viewerUrl } from "../services/siteviews";
import { visibleMember, displayName, requireWsAdmin, wsParam } from "../services/workspaces";
import type { AppEnv } from "../types";
import { registerDashboard } from "./dashboard";
import { registerReports } from "./reports";
import { registerVisitorActivity } from "./visitor-activity";

const PageRef = z
  .object({ id: z.string(), name: z.string(), subdomain: z.string(), viewerUrl: z.string().url() })
  .openapi("PageRef");
const Days = z.enum(["7", "30", "90"]);

const VisitorSchema = z
  .object({
    email: z.string(),
    name: z.string().nullable(),
    status: z
      .enum(["invited", "active"])
      .openapi({ description: "`invited`: has an invitation but never opened a page." }),
    source: z.object({
      type: z.enum(["invited", "verified", "comment"]),
      by: z.string().nullable().openapi({ description: "Who invited them." }),
    }),
    lastPage: PageRef.nullable(),
    sites: z
      .array(z.object({ id: z.string(), name: z.string(), invitedByMe: z.boolean() }))
      .openapi({
        description: "Sites with an invitation, visit or comment, including unopened invitations.",
      }),
    pages: z.number().int().openapi({ description: "Pages opened." }),
    views: z.number().int(),
    comments: z.number().int(),
    lastSeenAt: z.string().datetime().nullable(),
    firstSeenAt: z.string().datetime().nullable(),
  })
  .openapi("Visitor");

const listVisitors = defineOp({
  method: "get",
  path: "/api/workspaces/{ws}/visitors",
  operationId: "listVisitors",
  summary: "People outside the team who read your pages",
  description:
    "Everyone outside the workspace who was invited to a page, verified their email to open one, or commented. Admins only.",
  tags: ["Insights"],
  access: "user",
  cli: "visitors list",
  cliExample: "agenticpages visitors list --status active",
  request: {
    params: wsParam,
    query: z.object({
      status: z.enum(["invited", "active", "all"]).optional(),
      q: z.string().trim().max(100).optional(),
    }),
  },
  responses: {
    200: jsonResponse(
      z.object({
        stats: z.object({
          active: z.number().int(),
          invited: z.number().int(),
          pagesViewed: z.number().int(),
          views: z.number().int(),
        }),
        visitors: z.array(VisitorSchema),
      }),
    ),
  },
});

const getVisitor = defineOp({
  method: "get",
  path: "/api/workspaces/{ws}/visitors/{email}",
  operationId: "getVisitor",
  summary: "One visitor's pages and comments",
  tags: ["Insights"],
  access: "user",
  cli: "visitors get",
  cliExample: "agenticpages visitors get ana@client.com",
  request: {
    params: wsParam.extend({
      email: z
        .string()
        .min(3)
        .max(320)
        .openapi({ param: { name: "email", in: "path" }, example: "ana@client.com" }),
    }),
  },
  responses: {
    200: jsonResponse(
      z.object({
        visitor: VisitorSchema,
        pages: z.array(
          z.object({
            page: PageRef,
            views: z.number().int(),
            lastAt: z.string().datetime().nullable(),
            comments: z.number().int(),
            invitedAt: z.string().nullable(),
            invited: z.boolean(),
            role: z.enum(["view", "comment"]).nullable(),
            firstAt: z.string().datetime().nullable(),
          }),
        ),
        recentComments: z.array(
          z.object({
            id: z.string(),
            page: PageRef,
            body: z.string(),
            createdAt: z.string().datetime(),
          }),
        ),
      }),
    ),
  },
});

const Series = z.array(
  z.object({
    day: z.string().openapi({ example: "2026-12-22" }),
    views: z.number().int(),
    visitors: z.number().int(),
  }),
);

const getWorkspaceAnalytics = defineOp({
  method: "get",
  path: "/api/workspaces/{ws}/analytics",
  operationId: "getWorkspaceAnalytics",
  summary: "Workspace analytics",
  description:
    "Views and readers by day, top pages, the team's publishing, who reads (team, guests, anonymous) and comments by page. Admins only.",
  tags: ["Insights"],
  access: "user",
  cli: "analytics workspace",
  cliExample: "agenticpages analytics workspace --days 30",
  request: {
    params: wsParam,
    query: z.object({ days: Days.optional(), folder: z.string().max(64).optional() }),
  },
  responses: {
    200: jsonResponse(
      z.object({
        days: z.number().int(),
        totals: z.object({
          views: z.number().int(),
          visitors: z.number().int(),
          pages: z.number().int(),
          published: z.number().int().openapi({ description: "Pages created in the period." }),
          comments: z.number().int(),
          members: z.number().int(),
          activeMembers: z.number().int(),
        }),
        daily: Series,
        topPages: z.array(
          z.object({
            page: PageRef,
            views: z.number().int(),
            visitors: z.number().int(),
            comments: z.number().int(),
          }),
        ),
        people: z.array(
          z.object({
            email: z.string(),
            name: z.string().nullable(),
            pages: z.number().int(),
            published: z.number().int(),
            views: z.number().int(),
            comments: z.number().int(),
          }),
        ),
        readerMix: z.object({
          team: z.number().int(),
          guests: z.number().int(),
          anonymous: z.number().int(),
        }),
        commentsByPage: z.array(
          z.object({ page: PageRef, open: z.number().int(), resolved: z.number().int() }),
        ),
      }),
    ),
  },
});

const Traffic = z.object({
  days: z.number().int(),
  totals: z.object({
    views: z.number().int(),
    visitors: z.number().int(),
    comments: z.number().int(),
    openComments: z.number().int(),
  }),
  daily: Series,
});
const Readers = z.array(
  z.object({
    email: z.string(),
    name: z.string().nullable(),
    team: z.boolean(),
    views: z.number().int(),
    lastAt: z.string().datetime(),
  }),
);
const getPageStats = defineOp({
  method: "get",
  path: "/api/sites/{id}/stats",
  operationId: "getPageStats",
  summary: "A page's views, readers and comments",
  tags: ["Insights"],
  access: "user",
  cli: "sites stats",
  cliExample: "agenticpages sites stats q3-review --days 30",
  request: {
    params: z.object({ id: idParam("id", "st_a1b2c3d4e5f6g7h8") }),
    query: z.object({
      days: Days.optional(),
      section: z.enum(["traffic", "readers"]).optional().openapi({
        description:
          "Traffic with comment totals, or paginated recent readers. Omit for the combined report with up to 50 readers.",
      }),
      cursor: z
        .string()
        .min(1)
        .max(4096)
        .optional()
        .openapi({ description: "Use nextCursor from the previous readers response." }),
      limit: z.coerce
        .number()
        .int()
        .min(1)
        .max(25)
        .optional()
        .openapi({ description: "Readers per page, default 25." }),
    }),
  },
  responses: {
    200: jsonResponse(
      z.union([
        Traffic.extend({ readers: Readers }),
        Traffic,
        z.object({ days: z.number().int(), readers: Readers, nextCursor: z.string().nullable() }),
      ]),
    ),
  },
});

// ---------------------------------------------------------------- helpers

const dayOf = (d: Date) => d.toISOString().slice(0, 10);
const since = (days: number) => dayOf(new Date(Date.now() - (days - 1) * 86_400_000));
const pageRef = (env: AppEnv["Bindings"], s: Site, workspace: string | null) => ({
  id: s.id,
  name: s.name,
  subdomain: s.subdomain,
  viewerUrl: viewerUrl(env, s, workspace),
});

function fillDays(days: number, rows: { day: string; views: number; visitors: number }[]) {
  const by = new Map(rows.map((r) => [r.day, r]));
  return Array.from({ length: days }, (_, i) => {
    const d = dayOf(new Date(Date.now() - (days - 1 - i) * 86_400_000));
    const r = by.get(d);
    return { day: d, views: Number(r?.views ?? 0), visitors: Number(r?.visitors ?? 0) };
  });
}

function reportScope(workspaceId: string, userId: string) {
  return and(
    eq(sites.workspaceId, workspaceId),
    eq(sites.status, "active"),
    sql`NOT EXISTS (SELECT 1 FROM folders f WHERE f.id=${sites.folderId} AND f.personal=1 AND f.owner_id<>${userId})`,
  );
}

async function teamEmails(db: Db, workspaceId: string) {
  const rows = await db
    .select({ member: workspaceMembers, user: users })
    .from(workspaceMembers)
    .leftJoin(users, eq(users.id, workspaceMembers.userId))
    .where(and(visibleMember, eq(workspaceMembers.workspaceId, workspaceId)));
  return rows;
}

/** Everyone outside the team with an invitation, a view or a comment on the workspace's pages. */
async function visitorRows(
  db: Db,
  env: AppEnv["Bindings"],
  workspaceId: string,
  actor: { id: string; email: string },
  workspaceLabel: string | null,
) {
  const [pages, members] = await Promise.all([
    db.select().from(sites).where(reportScope(workspaceId, actor.id)),
    teamEmails(db, workspaceId),
  ]);
  const byId = new Map(pages.map((p) => [p.id, p]));
  const team = new Set(members.map((r) => r.member.email.toLowerCase()));
  const scope = db.select({ id: sites.id }).from(sites).where(reportScope(workspaceId, actor.id));
  const [shares, visits, cms] = await Promise.all([
    db.select().from(siteShares).where(inArray(siteShares.siteId, scope)),
    db.select().from(pageVisits).where(inArray(pageVisits.siteId, scope)),
    db
      .select({
        email: sql<string>`lower(${comments.authorEmail})`,
        siteId: comments.siteId,
        createdAt: comments.createdAt,
      })
      .from(comments)
      .where(and(inArray(comments.siteId, scope), isNull(comments.deletedAt))),
  ]);
  type Acc = {
    email: string;
    invitedBy: string | null;
    invited: boolean;
    sites: Map<string, boolean>;
    pages: Set<string>;
    views: number;
    comments: number;
    last: Date | null;
    first: Date | null;
    lastSite: string | null;
    commented: boolean;
  };
  const acc = new Map<string, Acc>();
  const get = (email: string) => {
    const e = email.toLowerCase();
    let a = acc.get(e);
    if (!a) {
      acc.set(
        e,
        (a = {
          email: e,
          invitedBy: null,
          invited: false,
          sites: new Map(),
          pages: new Set(),
          views: 0,
          comments: 0,
          last: null,
          first: null,
          lastSite: null,
          commented: false,
        }),
      );
    }
    return a;
  };
  for (const s of shares) {
    if (!byId.has(s.siteId) || team.has(s.email.toLowerCase())) continue;
    const a = get(s.email);
    a.sites.set(
      s.siteId,
      s.invitedBy === actor.id || s.invitedBy?.toLowerCase() === actor.email.toLowerCase(),
    );
    a.invited = true;
    a.invitedBy ??= s.invitedBy;
  }
  for (const v of visits) {
    if (!byId.has(v.siteId) || team.has(v.email.toLowerCase())) continue;
    const a = get(v.email);
    if (!a.sites.has(v.siteId)) a.sites.set(v.siteId, false);
    a.pages.add(v.siteId);
    a.views += v.views;
    if (!a.last || v.lastAt > a.last) {
      a.last = v.lastAt;
      a.lastSite = v.siteId;
    }
    if (!a.first || v.firstAt < a.first) a.first = v.firstAt;
  }
  for (const cm of cms) {
    if (!byId.has(cm.siteId) || team.has(cm.email)) continue;
    const a = get(cm.email);
    if (!a.sites.has(cm.siteId)) a.sites.set(cm.siteId, false);
    a.comments++;
    a.commented = true;
    if (!a.last || cm.createdAt > a.last) {
      a.last = cm.createdAt;
      a.lastSite = cm.siteId;
    }
    if (!a.first || cm.createdAt < a.first) a.first = cm.createdAt;
  }
  const emails = [...acc.keys()];
  const names = new Map<string, string | null>();
  for (let i = 0; i < emails.length; i += 90) {
    const batch = emails.slice(i, i + 90);
    const [guests, accounts] = await Promise.all([
      db
        .select({ email: readers.email, name: readers.name })
        .from(readers)
        .where(inArray(readers.email, batch)),
      db
        .select()
        .from(users)
        .where(and(isNull(users.deletedAt), inArray(users.email, batch))),
    ]);
    for (const r of guests) names.set(r.email, r.name);
    for (const u of accounts) {
      names.set(u.email.toLowerCase(), displayName(u) ?? names.get(u.email.toLowerCase()) ?? null);
    }
  }
  const inviterIds = distinct([...acc.values()].map((a) => a.invitedBy));
  const inviters = new Map<string, string>();
  for (let i = 0; i < inviterIds.length; i += 90) {
    for (const u of await db
      .select()
      .from(users)
      .where(inArray(users.id, inviterIds.slice(i, i + 90)))) {
      inviters.set(u.id, displayName(u) ?? u.email);
    }
  }
  const rows = [...acc.values()].map((a) => {
    const lastSite = a.lastSite ? byId.get(a.lastSite) : undefined;
    const status: "active" | "invited" = a.views > 0 || a.commented ? "active" : "invited";
    return {
      email: a.email,
      name: names.get(a.email) ?? null,
      status,
      source: a.invited
        ? {
            type: "invited" as const,
            by: a.invitedBy
              ? (inviters.get(a.invitedBy) ?? (a.invitedBy.includes("@") ? a.invitedBy : null))
              : null,
          }
        : a.commented
          ? { type: "comment" as const, by: null }
          : { type: "verified" as const, by: null },
      lastPage: lastSite ? pageRef(env, lastSite, workspaceLabel) : null,
      sites: Array.from(a.sites, ([id, invitedByMe]) => ({
        id,
        name: byId.get(id)!.name,
        invitedByMe,
      })),
      pages: a.pages.size,
      views: a.views,
      comments: a.comments,
      lastSeenAt: a.last?.toISOString() ?? null,
      firstSeenAt: a.first?.toISOString() ?? null,
    };
  });
  return { rows, byId, pagesViewed: new Set([...acc.values()].flatMap((a) => [...a.pages])).size };
}

// ---------------------------------------------------------------- routes

export function registerInsights(api: OpenAPIHono<AppEnv>) {
  registerReports(api);
  registerVisitorActivity(api);
  registerDashboard(api);
  api.openapi(listVisitors, async (c) => {
    const { ws: ref } = c.req.valid("param");
    const { status = "all", q } = c.req.valid("query");
    const { workspace } = await requireWsAdmin(c, ref);
    const { rows: all, pagesViewed } = await visitorRows(
      c.get("db"),
      c.env,
      workspace.id,
      c.get("user"),
      workspace.workspaceSubdomain,
    );
    const stats = {
      active: all.filter((v) => v.status === "active").length,
      invited: all.filter((v) => v.status === "invited").length,
      pagesViewed,
      views: all.reduce((n, v) => n + v.views, 0),
    };
    const needle = q?.toLowerCase();
    const visitors = all
      .filter((v) => status === "all" || v.status === status)
      .filter(
        (v) => !needle || v.email.includes(needle) || (v.name ?? "").toLowerCase().includes(needle),
      )
      .sort(
        (a, b) =>
          (b.lastSeenAt ?? "").localeCompare(a.lastSeenAt ?? "") || a.email.localeCompare(b.email),
      );
    return c.json({ stats, visitors }, 200);
  });

  api.openapi(getVisitor, async (c) => {
    const { ws: ref, email: raw } = c.req.valid("param");
    const email = raw.toLowerCase();
    const db = c.get("db");
    const { workspace } = await requireWsAdmin(c, ref);
    const { rows, byId } = await visitorRows(
      db,
      c.env,
      workspace.id,
      c.get("user"),
      workspace.workspaceSubdomain,
    );
    const visitor = rows.find((v) => v.email === email);
    if (!visitor) throw notFound("No such visitor");
    const ids = db
      .select({ id: sites.id })
      .from(sites)
      .where(reportScope(workspace.id, c.get("user").id));
    const [visits, shares, cms] = await Promise.all([
      db
        .select()
        .from(pageVisits)
        .where(and(eq(pageVisits.email, email), inArray(pageVisits.siteId, ids))),
      db
        .select({
          siteId: siteShares.siteId,
          createdAt: siteShares.createdAt,
          role: siteShares.role,
        })
        .from(siteShares)
        .where(and(eq(sql`lower(${siteShares.email})`, email), inArray(siteShares.siteId, ids))),
      db
        .select()
        .from(comments)
        .where(
          and(
            eq(sql`lower(${comments.authorEmail})`, email),
            inArray(comments.siteId, ids),
            isNull(comments.deletedAt),
          ),
        )
        .orderBy(sql`${comments.createdAt} desc`),
    ]);
    const siteIds = new Set([
      ...visits.map((v) => v.siteId),
      ...shares.map((s) => s.siteId),
      ...cms.map((m) => m.siteId),
    ]);
    const invited = new Map(shares.map((s) => [s.siteId, s]));
    const out = [...siteIds]
      .filter((id) => byId.has(id))
      .map((id) => {
        const v = visits.find((x) => x.siteId === id);
        return {
          page: pageRef(c.env, byId.get(id)!, workspace.workspaceSubdomain),
          views: v?.views ?? 0,
          lastAt: v?.lastAt.toISOString() ?? null,
          comments: cms.filter((m) => m.siteId === id).length,
          firstAt: v?.firstAt.toISOString() ?? null,
          role: invited.get(id)?.role ?? null,
          invitedAt: invited.get(id)?.createdAt.toISOString() ?? null,
          invited: invited.has(id),
        };
      })
      .sort((a, b) => (b.lastAt ?? "").localeCompare(a.lastAt ?? ""));
    const recentComments = cms
      .filter((m) => byId.has(m.siteId))
      .slice(0, 10)
      .map((m) => ({
        id: m.id,
        page: pageRef(c.env, byId.get(m.siteId)!, workspace.workspaceSubdomain),
        body: m.body,
        createdAt: m.createdAt.toISOString(),
      }));
    return c.json({ visitor, pages: out, recentComments }, 200);
  });

  api.openapi(getWorkspaceAnalytics, async (c) => {
    const { ws: ref } = c.req.valid("param");
    const q = c.req.valid("query");
    const days = Number(q.days ?? "30");
    const db = c.get("db");
    const { workspace } = await requireWsAdmin(c, ref);
    const pages = await db
      .select()
      .from(sites)
      .where(
        and(
          reportScope(workspace.id, c.get("user").id),
          q.folder ? eq(sites.folderId, q.folder) : undefined,
        ),
      );
    const ids = pages.length > 0 ? pages.map((p) => p.id) : ["-"];
    const byId = new Map(pages.map((p) => [p.id, p]));
    const from = since(days);
    const fromDate = new Date(`${from}T00:00:00Z`);
    const viewRows = await db
      .select()
      .from(pageViewDays)
      .where(and(inArray(pageViewDays.siteId, ids), gte(pageViewDays.day, from)));
    const team = await teamEmails(db, workspace.id);
    const teamSet = new Set(team.map((r) => r.member.email.toLowerCase()));

    const dayAgg = new Map<string, { views: number; visitors: Set<string> }>();
    const pageAgg = new Map<string, { views: number; visitors: Set<string> }>();
    const mix = {
      team: new Set<string>(),
      guests: new Set<string>(),
      anonymous: new Set<string>(),
    };
    const allVisitors = new Set<string>();
    for (const r of viewRows) {
      const d = dayAgg.get(r.day) ?? { views: 0, visitors: new Set() };
      d.views += r.views;
      d.visitors.add(r.visitor);
      dayAgg.set(r.day, d);
      const p = pageAgg.get(r.siteId) ?? { views: 0, visitors: new Set() };
      p.views += r.views;
      p.visitors.add(r.visitor);
      pageAgg.set(r.siteId, p);
      allVisitors.add(r.visitor);
      (r.known ? (teamSet.has(r.visitor) ? mix.team : mix.guests) : mix.anonymous).add(r.visitor);
    }
    const cms = await db
      .select()
      .from(comments)
      .where(and(inArray(comments.siteId, ids), isNull(comments.deletedAt)));
    const recentCms = cms.filter((m) => m.createdAt >= fromDate);
    const cmByPage = new Map<string, number>();
    for (const m of recentCms) cmByPage.set(m.siteId, (cmByPage.get(m.siteId) ?? 0) + 1);

    const topPages = [...pageAgg.entries()]
      .map(([id, a]) => ({
        page: pageRef(c.env, byId.get(id)!, workspace.workspaceSubdomain),
        views: a.views,
        visitors: a.visitors.size,
        comments: cmByPage.get(id) ?? 0,
      }))
      .sort((a, b) => b.views - a.views)
      .slice(0, 10);

    // The team: what each member published and how much their pages were read.
    const people = team
      .filter((r) => r.member.status === "active")
      .map((r) => {
        const own = pages.filter((p) => p.ownerId === r.member.userId);
        return {
          email: r.member.email,
          name: displayName(r.user),
          pages: own.length,
          published: own.filter((p) => p.createdAt >= fromDate).length,
          views: own.reduce((n, p) => n + (pageAgg.get(p.id)?.views ?? 0), 0),
          comments: recentCms.filter(
            (m) => m.authorEmail.toLowerCase() === r.member.email.toLowerCase(),
          ).length,
        };
      })
      .sort((a, b) => b.views - a.views || b.pages - a.pages);

    const roots = cms.filter((m) => !m.parentId);
    const cbp = new Map<string, { open: number; resolved: number }>();
    for (const m of roots) {
      const e = cbp.get(m.siteId) ?? { open: 0, resolved: 0 };
      if (m.resolvedAt) e.resolved++;
      else e.open++;
      cbp.set(m.siteId, e);
    }
    const commentsByPage = [...cbp.entries()]
      .map(([id, e]) => ({
        page: pageRef(c.env, byId.get(id)!, workspace.workspaceSubdomain),
        ...e,
      }))
      .sort((a, b) => b.open + b.resolved - (a.open + a.resolved))
      .slice(0, 10);

    const activeSince = await db
      .select({ email: pageVisits.email })
      .from(pageVisits)
      .where(and(inArray(pageVisits.siteId, ids), gte(pageVisits.lastAt, fromDate)));
    const activeMembers = new Set(
      activeSince.map((r) => r.email.toLowerCase()).filter((e) => teamSet.has(e)),
    );
    for (const p of pages) {
      if (p.createdAt >= fromDate) {
        const owner = team.find((r) => r.member.userId === p.ownerId);
        if (owner) activeMembers.add(owner.member.email.toLowerCase());
      }
    }

    return c.json(
      {
        days,
        totals: {
          views: viewRows.reduce((n, r) => n + r.views, 0),
          visitors: allVisitors.size,
          pages: pages.filter((p) => !p.archivedAt).length,
          published: pages.filter((p) => p.createdAt >= fromDate).length,
          comments: recentCms.length,
          members: team.filter((r) => r.member.status === "active").length,
          activeMembers: activeMembers.size,
        },
        daily: fillDays(
          days,
          [...dayAgg.entries()].map(([day, a]) => ({
            day,
            views: a.views,
            visitors: a.visitors.size,
          })),
        ),
        topPages,
        people,
        readerMix: { team: mix.team.size, guests: mix.guests.size, anonymous: mix.anonymous.size },
        commentsByPage,
      },
      200,
    );
  });

  api.openapi(getPageStats, async (c) => {
    const { id } = c.req.valid("param");
    const q = c.req.valid("query");
    const days = Number(q.days ?? "30");
    const db = c.get("db");
    const { site } = await requirePage(c, id, "edit");
    if (q.section === "readers") {
      const secret = c.env.TOKEN_ENCRYPTION_KEY;
      if (!secret) throw new HttpError(503, "not_configured", "Reader pagination unavailable");
      const limit = q.limit ?? 25;
      const scope = { t: "site-readers" as const, site: site.id, editor: c.get("user").id };
      let resume: ReaderPosition | undefined;
      if (q.cursor) {
        try {
          const data = readersCursor.parse(JSON.parse(await decryptText(secret, q.cursor)));
          if (
            data.site !== scope.site ||
            data.editor !== scope.editor ||
            data.expires <= Date.now()
          ) {
            throw new Error("Cursor scope mismatch");
          }
          resume = { lastAt: new Date(data.lastAt), email: data.email };
        } catch {
          throw badRequest("Invalid or expired readers cursor");
        }
      }
      const recent = await recentReaders(db, site, limit + 1, resume);
      const last = recent[limit - 1];
      // A reader email is part of the sort key. Keep it out of URLs and request logs.
      const nextCursor =
        recent.length > limit && last
          ? await encryptText(
              secret,
              JSON.stringify({
                ...scope,
                lastAt: last.lastAt,
                email: last.email,
                expires: Date.now() + 900_000,
              } satisfies z.infer<typeof readersCursor>),
            )
          : null;
      return c.json({ days, readers: recent.slice(0, limit), nextCursor }, 200);
    }
    if (q.cursor !== undefined || q.limit !== undefined) {
      throw badRequest("Paging requires section=readers");
    }
    if (q.section === "traffic") return c.json(await pageTraffic(db, site.id, days), 200);
    const [traffic, recent] = await Promise.all([
      pageTraffic(db, site.id, days),
      recentReaders(db, site, 50),
    ]);
    return c.json({ ...traffic, readers: recent }, 200);
  });
}

async function pageTraffic(db: Db, siteId: string, days: number) {
  const period = and(eq(pageViewDays.siteId, siteId), gte(pageViewDays.day, since(days)));
  const [daily, [audience], [threads]] = await Promise.all([
    db
      .select({
        day: pageViewDays.day,
        views: sql<number>`sum(${pageViewDays.views})`,
        visitors: countDistinct(pageViewDays.visitor),
      })
      .from(pageViewDays)
      .where(period)
      .groupBy(pageViewDays.day),
    db
      .select({ visitors: countDistinct(pageViewDays.visitor) })
      .from(pageViewDays)
      .where(period),
    db
      .select({
        comments: count(),
        openComments: sql<number>`count(*) filter (where ${comments.parentId} is null and ${comments.resolvedAt} is null)`,
      })
      .from(comments)
      .where(and(eq(comments.siteId, siteId), isNull(comments.deletedAt))),
  ]);
  const totals = {
    views: daily.reduce((total, row) => total + row.views, 0),
    visitors: audience!.visitors,
    ...threads!,
  };
  return { days, totals, daily: fillDays(days, daily) };
}

// Limit the visit rows before looking up identities. Several account records can share an email.
type ReaderPosition = { lastAt: Date; email: string };
async function recentReaders(db: Db, site: Site, limit: number, resume?: ReaderPosition) {
  const after =
    resume &&
    or(
      lt(pageVisits.lastAt, resume.lastAt),
      and(eq(pageVisits.lastAt, resume.lastAt), gt(pageVisits.email, resume.email)),
    );
  const visits = await db
    .select({ email: pageVisits.email, views: pageVisits.views, lastAt: pageVisits.lastAt })
    .from(pageVisits)
    .where(and(eq(pageVisits.siteId, site.id), after))
    .orderBy(desc(pageVisits.lastAt), pageVisits.email)
    .limit(limit);
  if (visits.length === 0) return [];
  const emails = visits.map((v) => v.email);
  const [guests, accounts, members] = await Promise.all([
    db
      .select({ email: readers.email, name: readers.name })
      .from(readers)
      .where(inArray(readers.email, emails)),
    db
      .select({ email: users.email, firstName: users.firstName, lastName: users.lastName })
      .from(users)
      .where(and(isNull(users.deletedAt), inArray(users.email, emails))),
    site.workspaceId
      ? db
          .select({ email: workspaceMembers.email })
          .from(workspaceMembers)
          .where(
            and(
              visibleMember,
              eq(workspaceMembers.workspaceId, site.workspaceId),
              inArray(workspaceMembers.email, emails),
            ),
          )
      : [],
  ]);
  const names = new Map(guests.map((r) => [r.email, r.name]));
  for (const account of accounts) names.set(account.email.toLowerCase(), displayName(account));
  const team = new Set(members.map((m) => m.email.toLowerCase()));
  return visits.map((v) => ({
    email: v.email,
    name: names.get(v.email.toLowerCase()) ?? null,
    team: team.has(v.email.toLowerCase()),
    views: v.views,
    lastAt: v.lastAt.toISOString(),
  }));
}
