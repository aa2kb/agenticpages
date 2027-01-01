import type { OpenAPIHono } from "@hono/zod-openapi";
/**
 * The Pages directory, folders and drives, stars and the dashboard (docs/features/team-workspaces.md).
 * Folders and pages show together, folders first. A drive is a shared top-level folder that can hold folders.
 */
import { and, count, desc, eq, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import type { Context } from "hono";

import {
  comments,
  folderMembers,
  folders,
  pageViewDays,
  pageVisits,
  siteShares,
  sites,
  stars,
  users,
  workspaceMembers,
} from "../../db/schema";
import type { Folder, Site, User } from "../../db/schema";
import { rows as selectRows } from "../helpers/db";
import type { Db } from "../helpers/db";
import { badRequest, conflict, forbidden, notFound } from "../helpers/errors";
import { newId } from "../helpers/ids";
import { defineOp, idParam, jsonBody, jsonResponse, z } from "../helpers/openapi";
import {
  OkSchema,
  OptionalPageQuery,
  PageMetaSchema,
  PageQuery,
  pageMeta,
  pageOf,
} from "../helpers/schemas";
import { directoryActivity, siteActivity } from "../services/directory-activity";
import { checkDriveName, joinDrive } from "../services/drives";
import { pageCounts, pageMetric } from "../services/page-metrics";
import {
  atLeast,
  folderRole,
  isWorkspaceAdmin,
  loadAccess,
  roleFor,
} from "../services/permissions";
import type { AccessCtx, PageRole } from "../services/permissions";
import { requirePage, siteHost } from "../services/sites";
import { AccessLevelSchema, PageKindSchema, viewerUrl } from "../services/siteviews";
import {
  visibleMember,
  displayName,
  logActivity,
  resolveWorkspace,
  wsParam,
} from "../services/workspaces";
import type { WsAccess } from "../services/workspaces";
import type { AppEnv } from "../types";

const Role = z.enum(["view", "comment", "edit", "manage"]);
const Person = z
  .object({
    id: z.string(),
    email: z.string(),
    name: z.string().nullable(),
    imageUrl: z.string().nullable(),
  })
  .openapi("Person");

export const PageItemSchema = z
  .object({
    id: z.string().openapi({ example: "st_a1b2c3d4e5f6g7h8" }),
    name: z.string(),
    activity: siteActivity.optional(),
    artwork: z
      .object({
        seed: z.number().int(),
        hue: z.number(),
        variant: z.number().int(),
        remote: z.boolean(),
      })
      .openapi({
        deprecated: true,
        description: "Fixed values for older clients. No image is generated.",
      }),
    subdomain: z.string(),
    url: z.string().url(),
    viewerUrl: z.string().url(),
    kind: PageKindSchema,
    source: z.string().nullable(),
    folderId: z.string().nullable(),
    folderName: z.string().nullable(),
    owner: Person,
    accessLevel: AccessLevelSchema,
    audienceRole: z.enum(["view", "comment"]),
    guestCount: z.number().int().openapi({ description: "Invited people." }),
    commentCount: z.number().int().openapi({ description: "Comments and replies." }),
    openComments: z.number().int().openapi({ description: "Unresolved threads." }),
    starred: z.boolean(),
    role: Role.openapi({ description: "What you can do with it." }),
    activeVersion: z.number().int().nullable(),
    archivedAt: z.string().datetime().nullable(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .openapi("PageItem");

const driveFlags = {
  personal: z
    .boolean()
    .openapi({ description: "A protected Personal Drive. Only your own drive is primary." }),
  can: z.object({
    rename: z.boolean(),
    delete: z.boolean(),
    share: z.boolean(),
    join: z.boolean(),
  }),
};

export const FolderSchema = z
  .object({
    id: z.string().openapi({ example: "fd_a1b2c3d4e5f6g7h8" }),
    name: z.string(),
    kind: z.enum(["folder", "drive"]),
    parentId: z.string().nullable(),
    ...driveFlags,
    owner: Person,
    role: Role,
    memberCount: z.number().int(),
    pageCount: z.number().int(),
    starred: z.boolean(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .openapi("Folder");

const FolderMemberSchema = z
  .object({
    id: z.string(),
    userId: z.string(),
    email: z.string(),
    name: z.string().nullable(),
    imageUrl: z.string().nullable(),
    role: z.enum(["editor", "viewer"]),
    createdAt: z.string().datetime(),
  })
  .openapi("FolderMember");

const View = z.enum([
  "all",
  "sites",
  "starred",
  "archive",
  "shared",
  "shared-with-me",
  "shared-by-me",
]);
const ItemType = z.enum(["folder", "drive", "page", "presentation", "website", "app"]);

const listPages = defineOp({
  method: "get",
  path: "/api/workspaces/{ws}/pages",
  operationId: "listPages",
  summary: "Browse pages and folders",
  description:
    "The directory: folders first, then pages. `view` picks the list (all, sites, starred, archive, shared, shared-with-me, shared-by-me); in `all`, `folder` opens a folder " +
    "(default: the top level). Use `sites` for a flat list across all accessible drives. `q` searches every page and folder you can open.",
  tags: ["Pages"],
  access: "user",
  cli: "pages list",
  cliExample: "agenticpages pages list --view starred --type presentation",
  request: {
    params: wsParam,
    query: z.object({
      view: View.optional(),
      folder: z.string().max(64).optional().openapi({ description: "Folder or drive id." }),
      mine: z.enum(["true", "false"]).optional().openapi({ description: "Only items you own." }),
      type: ItemType.optional(),
      q: z.string().trim().max(100).optional(),
      activity: z.literal("30").optional().openapi({
        description:
          "Thirty UTC days for editable sites. Measured sessions and clicks require workspace administration.",
      }),
      sort: z.enum(["recent", "name"]).optional(),
    }),
  },
  responses: {
    200: jsonResponse(
      z.object({
        folder: FolderSchema.nullable().openapi({
          description: "The open folder, when `folder` is given.",
        }),
        breadcrumb: z.array(
          z.object({ id: z.string(), name: z.string(), kind: z.enum(["folder", "drive"]) }),
        ),
        folders: z.array(FolderSchema),
        pages: z.array(PageItemSchema),
      }),
    ),
  },
});

const PageRow = z
  .object(
    PageItemSchema.omit({
      activity: true,
      owner: true,
      folderName: true,
      guestCount: true,
      commentCount: true,
      openComments: true,
    }).shape,
  )
  .openapi("PageRow");
const listPageRows = defineOp({
  method: "get",
  path: "/api/workspaces/{ws}/pages/rows",
  operationId: "listPageRows",
  summary: "List page rows without activity or related records",
  description:
    "Newest updates first. Use sites across drives, all within a folder or the primary drive, starred or archive.",
  tags: ["Pages"],
  access: "user",
  cli: "pages rows",
  cliExample: "agenticpages pages rows --view sites",
  request: {
    params: wsParam,
    query: PageQuery.extend({
      limit: z.coerce.number().int().min(1).max(100).default(25),
      view: z.enum(["sites", "all", "archive", "starred"]).default("all"),
      folder: z.string().min(1).max(64).optional(),
    }),
  },
  responses: { 200: jsonResponse(z.object({ pages: z.array(PageRow), page: PageMetaSchema })) },
});

const metricNumber = z.number().int().nullable();
const item = z.object({ id: z.string() });
const metricItem = z.union([
  item.extend({ visits: metricNumber }),
  item.extend({ comments: metricNumber }),
  item.extend({ clicks: metricNumber }),
  item.extend({ views: metricNumber, clickedViews: metricNumber }),
  item.extend({ daily: z.array(z.number().int()).length(30).nullable() }),
  item.extend({ openComments: metricNumber, commentCount: metricNumber }),
  item.extend({ guestCount: metricNumber }),
  item.extend({ owner: Person }),
]);
const getPageMetric = defineOp({
  method: "get",
  path: "/api/workspaces/{ws}/pages/metrics/{metric}",
  operationId: "getPageMetric",
  summary: "Read one metric for a batch of pages",
  description:
    "Activity covers 30 UTC days including today and requires edit access. Visits count measured sessions for admins with detailed analytics, otherwise viewer opens. Clicks and clicked views require measurement. Daily views run oldest first. Open comments counts visible unresolved threads and includes a separate total of comments and replies across all dates. Unavailable numbers are null. Inaccessible pages are omitted.",
  tags: ["Pages"],
  access: "user",
  cli: "pages metrics",
  cliExample: "agenticpages pages metrics daily st_a1b2c3d4e5f6g7h8",
  request: {
    params: wsParam.extend({
      metric: pageMetric.openapi({ param: { name: "metric", in: "path" } }),
    }),
    query: z.object({
      ids: z
        .string()
        .max(6499)
        .regex(/^[A-Za-z0-9_-]{1,64}(,[A-Za-z0-9_-]{1,64}){0,99}$/)
        .openapi({ description: "One to 100 comma-separated page IDs." }),
    }),
  },
  responses: {
    200: jsonResponse(z.object({ source: siteActivity.shape.source, items: z.array(metricItem) })),
  },
});

const accessFields = {
  id: sites.id,
  ownerId: sites.ownerId,
  status: sites.status,
  workspaceId: sites.workspaceId,
  accessLevel: sites.accessLevel,
  audienceRole: sites.audienceRole,
  folderId: sites.folderId,
  archivedAt: sites.archivedAt,
};
const rowFields = {
  ...accessFields,
  name: sites.name,
  subdomain: sites.subdomain,
  kind: sites.kind,
  source: sites.source,
  activeVersion: sites.activeVersion,
  createdAt: sites.createdAt,
  updatedAt: sites.updatedAt,
};
const values = (ids: string[]) =>
  sql`(select value from jsonb_array_elements_text(${JSON.stringify(ids)}))`;
const activitySource = (ws: WsAccess) =>
  ws.workspace.analyticsEnabled
    ? ws.admin && ws.workspace.detailedAnalytics
      ? "measured"
      : "viewer"
    : "off";

const getDashboard = defineOp({
  method: "get",
  path: "/api/workspaces/{ws}/dashboard",
  operationId: "getDashboard",
  summary: "Your dashboard",
  description: "Your numbers, pages to continue, recent comments and what was shared with you.",
  tags: ["Pages"],
  access: "user",
  cli: "dashboard",
  cliExample: "agenticpages dashboard",
  request: { params: wsParam },
  responses: {
    200: jsonResponse(
      z.object({
        stats: z.object({
          myPages: z.number().int(),
          views: z
            .number()
            .int()
            .openapi({ description: "Views of your pages in the last 30 days." }),
          openComments: z.number().int(),
          starred: z.number().int(),
        }),
        continue: z.array(PageItemSchema.extend({ lastOpenedAt: z.string().datetime() })),
        recentComments: z.array(
          z.object({
            id: z.string(),
            siteId: z.string(),
            pageName: z.string(),
            authorEmail: z.string(),
            authorName: z.string().nullable(),
            body: z.string(),
            createdAt: z.string().datetime(),
          }),
        ),
        shared: z.array(PageItemSchema),
      }),
    ),
  },
});

const fdParam = z.object({ id: idParam("id", "fd_a1b2c3d4e5f6g7h8") });

const createFolder = defineOp({
  method: "post",
  path: "/api/workspaces/{ws}/folders",
  operationId: "createFolder",
  summary: "Create a folder or drive",
  description:
    "Personal Drive is reserved, ignoring case and extra whitespace. Create a shared drive or a folder at the top level, or a folder inside a drive.",
  tags: ["Folders"],
  access: "user",
  cli: "folders create",
  cliExample: 'agenticpages folders create "Q3 reviews" --drive',
  request: {
    params: wsParam,
    body: jsonBody(
      z.object({
        name: z.string().trim().min(1).max(80),
        kind: z.enum(["folder", "drive"]).default("folder"),
        parentId: z
          .string()
          .max(64)
          .nullable()
          .optional()
          .openapi({ description: "Drive to put the folder in." }),
      }),
    ),
  },
  responses: { 201: jsonResponse(z.object({ folder: FolderSchema }), "Created") },
});
const getFolder = defineOp({
  method: "get",
  path: "/api/folders/{id}",
  operationId: "getFolder",
  summary: "Get a folder or drive with its members",
  tags: ["Folders"],
  access: "user",
  cli: "folders get",
  request: { params: fdParam },
  responses: {
    200: jsonResponse(z.object({ folder: FolderSchema, members: z.array(FolderMemberSchema) })),
  },
});
const updateFolder = defineOp({
  method: "patch",
  path: "/api/folders/{id}",
  operationId: "updateFolder",
  summary: "Rename a folder or drive",
  description: "Personal Drive has a fixed, reserved name.",
  tags: ["Folders"],
  access: "user",
  cli: "folders rename",
  cliExample: 'agenticpages folders rename fd_a1b2c3d4e5f6g7h8 "Q4 reviews"',
  request: {
    params: fdParam,
    body: jsonBody(z.object({ name: z.string().trim().min(1).max(80) })),
  },
  responses: { 200: jsonResponse(z.object({ folder: FolderSchema })) },
});
const deleteFolder = defineOp({
  method: "delete",
  path: "/api/folders/{id}",
  operationId: "deleteFolder",
  summary: "Delete a folder or drive",
  description:
    "Personal Drive cannot be deleted. For other folders and drives, pages move up a level (to the drive, or the top level).",
  tags: ["Folders"],
  access: "user",
  cli: "folders delete",
  request: { params: fdParam },
  responses: { 200: jsonResponse(OkSchema) },
});
const addFolderMember = defineOp({
  method: "post",
  path: "/api/folders/{id}/members",
  operationId: "addFolderMember",
  summary: "Share a folder or drive with a workspace member",
  description:
    "Personal Drive and its folders cannot be shared. For shared drives, editor and viewer roles apply to their folders too.",
  tags: ["Folders"],
  access: "user",
  cli: "folders share",
  cliExample: "agenticpages folders share fd_a1b2c3d4e5f6g7h8 ana@acme.com --role editor",
  request: {
    params: fdParam,
    body: jsonBody(
      z.object({
        email: z.string().trim().toLowerCase().email().max(254),
        role: z.enum(["editor", "viewer"]).default("viewer"),
      }),
    ),
  },
  responses: { 201: jsonResponse(z.object({ member: FolderMemberSchema }), "Added") },
});
const updateFolderMember = defineOp({
  method: "patch",
  path: "/api/folders/{id}/members/{memberId}",
  operationId: "updateFolderMember",
  summary: "Change a folder member's role",
  tags: ["Folders"],
  access: "user",
  cli: "folders role",
  request: {
    params: fdParam.extend({ memberId: idParam("memberId", "fm_abc123") }),
    body: jsonBody(z.object({ role: z.enum(["editor", "viewer"]) })),
  },
  responses: { 200: jsonResponse(z.object({ member: FolderMemberSchema })) },
});
const removeFolderMember = defineOp({
  method: "delete",
  path: "/api/folders/{id}/members/{memberId}",
  operationId: "removeFolderMember",
  summary: "Stop sharing a folder with someone",
  tags: ["Folders"],
  access: "user",
  cli: "folders unshare",
  request: { params: fdParam.extend({ memberId: idParam("memberId", "fm_abc123") }) },
  responses: { 200: jsonResponse(OkSchema) },
});

const StarBody = z.object({ type: z.enum(["page", "folder"]), id: z.string().max(64) });
const addStar = defineOp({
  method: "put",
  path: "/api/stars",
  operationId: "addStar",
  summary: "Star a page or folder",
  tags: ["Pages"],
  access: "user",
  cli: "stars add",
  cliExample: "agenticpages stars add st_a1b2c3d4e5f6g7h8",
  request: { body: jsonBody(StarBody) },
  responses: { 200: jsonResponse(OkSchema) },
});
const removeStar = defineOp({
  method: "delete",
  path: "/api/stars/{type}/{id}",
  operationId: "removeStar",
  summary: "Unstar a page or folder",
  tags: ["Pages"],
  access: "user",
  cli: "stars remove",
  request: {
    params: z.object({
      type: z.enum(["page", "folder"]).openapi({ param: { name: "type", in: "path" } }),
      id: idParam("id"),
    }),
  },
  responses: { 200: jsonResponse(OkSchema) },
});

// ---------------------------------------------------------------- helpers

const person = (
  u: Pick<User, "id" | "email" | "firstName" | "lastName" | "profileImageUrl"> | undefined,
  fallbackId: string,
) =>
  u
    ? { id: u.id, email: u.email, name: displayName(u), imageUrl: u.profileImageUrl }
    : { id: fallbackId, email: "", name: null, imageUrl: null };

function folderAccess(f: Folder, userId: string | null, admin: boolean, grant: PageRole): PageRole {
  if (f.ownerId === userId) return "manage";
  if (f.personal) return admin ? "view" : "none";
  return admin ? "manage" : grant;
}

export function roleOnFolder(ctx: AccessCtx, f: Folder): PageRole {
  return folderAccess(f, ctx.userId, isWorkspaceAdmin(ctx.wsRole), folderRole(ctx, f.id));
}

function folderFlags(f: Folder, role: PageRole) {
  const personal = f.kind === "drive" && f.personal;
  const edit = role === "manage" || (role === "edit" && !f.id.startsWith("dr_"));
  return {
    personal,
    can: {
      rename: !personal && edit,
      delete: !personal && (role === "manage" || (Boolean(f.parentId) && edit)),
      share: !f.personal && edit,
      join: !f.personal && f.kind === "drive" && f.id.startsWith("dr_") && role === "none",
    },
  };
}

function requireShareable(f: Folder) {
  if (f.personal) {
    throw conflict("Personal Drive and its folders cannot be shared", "personal_drive");
  }
}

async function usersById(db: Db, ids: string[]) {
  const uniq = [...new Set(ids)];
  if (uniq.length === 0) return new Map<string, User>();
  const rows = await db
    .select()
    .from(users)
    .where(sql`${users.id} in ${values(uniq)}`);
  return new Map(rows.map((u) => [u.id, u]));
}

/** Builds directory rows for pages: owners, folder names, counts and stars in a few queries. */
async function pageItems(c: Context<AppEnv>, ws: WsAccess, rows: { site: Site; role: PageRole }[]) {
  // Keep each directory aggregation within PostgreSQL's parameter limit across large drives.
  if (rows.length > 90) {
    const items = [];
    for (let i = 0; i < rows.length; i += 90) {
      items.push(...(await pageBatch(c, ws, rows.slice(i, i + 90))));
    }
    return items;
  }
  return pageBatch(c, ws, rows);
}

async function pageBatch(c: Context<AppEnv>, ws: WsAccess, rows: { site: Site; role: PageRole }[]) {
  const db = c.get("db");
  const ids = rows.map((r) => r.site.id);
  if (ids.length === 0) return [];
  const owners = await usersById(
    db,
    rows.map((r) => r.site.ownerId),
  );
  const folderIds = [...new Set(rows.map((r) => r.site.folderId).filter(Boolean))] as string[];
  const fl =
    folderIds.length > 0
      ? await db
          .select({ id: folders.id, name: folders.name })
          .from(folders)
          .where(
            and(
              eq(folders.workspaceId, ws.workspace.id),
              inArray(folders.id, folderIds),
              ws.admin
                ? undefined
                : or(eq(folders.personal, false), eq(folders.ownerId, c.get("user").id)),
            ),
          )
      : [];
  const folderName = new Map(fl.map((f) => [f.id, f.name]));
  const shareCounts = await db
    .select({ id: siteShares.siteId, n: count() })
    .from(siteShares)
    .where(inArray(siteShares.siteId, ids))
    .groupBy(siteShares.siteId);
  const guests = new Map(shareCounts.map((r) => [r.id, r.n]));
  const cc = await db
    .select({
      id: comments.siteId,
      n: count(),
      open: sql<number>`sum(case when ${comments.parentId} is null and ${comments.resolvedAt} is null then 1 else 0 end)`,
    })
    .from(comments)
    .where(and(inArray(comments.siteId, ids), isNull(comments.deletedAt)))
    .groupBy(comments.siteId);
  const counts = new Map(cc.map((r) => [r.id, r]));
  const st = await db
    .select({ id: stars.itemId })
    .from(stars)
    .where(
      and(
        eq(stars.userId, c.get("user").id),
        eq(stars.itemType, "page"),
        inArray(stars.itemId, ids),
      ),
    );
  const starred = new Set(st.map((s) => s.id));
  return rows.map(({ site: s, role }) => ({
    ...pageRow(c, s, role, starred.has(s.id), ws.workspace.workspaceSubdomain),
    folderId: s.folderId && folderName.has(s.folderId) ? s.folderId : null,
    folderName: s.folderId ? (folderName.get(s.folderId) ?? null) : null,
    owner: person(owners.get(s.ownerId), s.ownerId),
    guestCount: guests.get(s.id) ?? 0,
    commentCount: Number(counts.get(s.id)?.n ?? 0),
    openComments: Number(counts.get(s.id)?.open ?? 0),
  }));
}

function pageRow(
  c: Context<AppEnv>,
  s: Pick<Site, keyof typeof rowFields>,
  role: PageRole,
  starred: boolean,
  workspace: string | null,
) {
  const url = viewerUrl(c.env, s, workspace);
  return {
    id: s.id,
    name: s.name,
    // Keep older clients compatible without deriving artwork from site details.
    artwork: { seed: 0, hue: 0, variant: 0, remote: false },
    subdomain: s.subdomain,
    url: c.env.WORKSPACE_VIEWER === "1" ? url : `https://${siteHost(c.env, s)}`,
    viewerUrl: url,
    kind: s.kind,
    source: s.source,
    folderId: s.folderId,
    accessLevel: s.accessLevel,
    audienceRole: s.audienceRole,
    starred,
    role: role as Exclude<PageRole, "none">,
    activeVersion: s.activeVersion,
    archivedAt: s.archivedAt?.toISOString() ?? null,
    createdAt: s.createdAt.toISOString(),
    updatedAt: s.updatedAt.toISOString(),
  };
}

async function folderItems(c: Context<AppEnv>, ctx: AccessCtx, rows: Folder[]) {
  const db = c.get("db");
  if (rows.length === 0) return [];
  // Pass the workspace’s drive IDs as a single parameter.
  const ids = values(rows.map((f) => f.id));
  const [owners, mc, pc, st] = await Promise.all([
    usersById(
      db,
      rows.map((f) => f.ownerId),
    ),
    db
      .select({ id: folderMembers.folderId, n: count() })
      .from(folderMembers)
      .innerJoin(users, and(eq(users.id, folderMembers.userId), isNull(users.deletedAt)))
      .where(sql`${folderMembers.folderId} in ${ids}`)
      .groupBy(folderMembers.folderId),
    db
      .select({ id: sites.folderId, n: count() })
      .from(sites)
      .where(
        and(
          eq(sites.workspaceId, ctx.workspace!.id),
          sql`${sites.folderId} in ${ids}`,
          eq(sites.status, "active"),
          isNull(sites.archivedAt),
        ),
      )
      .groupBy(sites.folderId),
    db
      .select({ id: stars.itemId })
      .from(stars)
      .where(
        and(
          eq(stars.userId, c.get("user").id),
          eq(stars.itemType, "folder"),
          sql`${stars.itemId} in ${ids}`,
        ),
      ),
  ]);
  const members = new Map(mc.map((r) => [r.id, r.n]));
  const pages = new Map(pc.map((r) => [r.id!, r.n]));
  const starred = new Set(st.map((s) => s.id));
  return rows.map((f) => ({
    id: f.id,
    name: f.name,
    kind: f.kind,
    parentId: f.parentId,
    ...folderFlags(f, roleOnFolder(ctx, f)),
    owner: person(owners.get(f.ownerId), f.ownerId),
    role: roleOnFolder(ctx, f) as Exclude<PageRole, "none">,
    memberCount: members.get(f.id) ?? 0,
    pageCount: pages.get(f.id) ?? 0,
    starred: starred.has(f.id),
    createdAt: f.createdAt.toISOString(),
    updatedAt: f.updatedAt.toISOString(),
  }));
}

async function accessFor(c: Context<AppEnv>, ws: WsAccess) {
  const user = c.get("user");
  return loadAccess(c.get("db"), ws.workspace, { userId: user.id, email: user.email });
}

// resolveWorkspace already established active membership. Load just the grants
// needed by roleFor, in parallel, with no per-page membership lookups.
async function directoryAccess(
  c: Context<AppEnv>,
  ws: WsAccess,
  ids?: string[],
): Promise<AccessCtx | null> {
  const db = c.get("db");
  const userId = c.get("user").id;
  // Skip page grants for admins only when no other member has personal pages.
  if (ws.admin && !ids) {
    const [other] = await db
      .select({ id: sites.id })
      .from(sites)
      .innerJoin(folders, eq(folders.id, sites.folderId))
      .where(
        and(
          eq(sites.workspaceId, ws.workspace.id),
          eq(folders.personal, true),
          ne(folders.ownerId, userId),
          eq(sites.status, "active"),
        ),
      )
      .limit(1);
    if (!other) return null;
  }
  const email = c.get("user").email.toLowerCase();
  const [tree, grants] = await Promise.all([
    db
      .select({
        id: folders.id,
        parent: folders.parentId,
        owner: folders.ownerId,
        personal: folders.personal,
        role: folderMembers.role,
      })
      .from(folders)
      .leftJoin(
        folderMembers,
        and(eq(folderMembers.folderId, folders.id), eq(folderMembers.userId, userId)),
      )
      .where(eq(folders.workspaceId, ws.workspace.id)),
    db
      .select({ id: siteShares.siteId, role: siteShares.role })
      .from(siteShares)
      .innerJoin(sites, eq(sites.id, siteShares.siteId))
      .where(
        and(
          eq(sites.workspaceId, ws.workspace.id),
          eq(siteShares.email, email),
          ids ? sql`${siteShares.siteId} in ${values(ids)}` : undefined,
        ),
      ),
  ]);
  const folderRoles: AccessCtx["folderRoles"] = new Map();
  for (const f of tree) {
    if (f.owner === userId || f.role === "editor") folderRoles.set(f.id, "edit");
    else if (f.role === "viewer") folderRoles.set(f.id, "view");
  }
  return {
    workspace: ws.workspace,
    wsRole: ws.role,
    userId,
    email,
    platformAdmin: false,
    folderRoles,
    otherPersonal: new Set(tree.filter((f) => f.personal && f.owner !== userId).map((f) => f.id)),
    folderParents: new Map(tree.map((f) => [f.id, f.parent])),
    shareRoles: new Map(grants.map((g) => [g.id, g.role])),
  };
}

async function loadFolder(c: Context<AppEnv>, id: string, min: PageRole) {
  const db = c.get("db");
  const [f] = await db.select().from(folders).where(eq(folders.id, id)).limit(1);
  if (!f) throw notFound("No such folder");
  const ws = await resolveWorkspace(c, f.workspaceId).catch(() => {
    throw notFound("No such folder");
  });
  const ctx = await accessFor(c, ws);
  const role = roleOnFolder(ctx, f);
  if (role === "none") throw notFound("No such folder");
  if (id.startsWith("dr_") && min === "edit" && role !== "manage") {
    throw forbidden("Only managers can change a drive");
  }
  if (!atLeast(role, min)) {
    throw forbidden(
      min === "manage"
        ? "Only the folder's owner and workspace admins can do this"
        : "You can only view this folder",
    );
  }
  return { folder: f, ws, ctx, role };
}

async function folderMemberRows(db: Db, folderId: string) {
  const rows = await db
    .select({ m: folderMembers, u: users })
    .from(folderMembers)
    .innerJoin(users, and(eq(users.id, folderMembers.userId), isNull(users.deletedAt)))
    .where(eq(folderMembers.folderId, folderId));
  return rows.map(({ m, u }) => ({
    id: m.id,
    userId: u.id,
    email: u.email,
    name: displayName(u),
    imageUrl: u.profileImageUrl,
    role: m.role,
    createdAt: m.createdAt.toISOString(),
  }));
}

const pageKinds: ReadonlySet<string> = new Set(["page", "presentation", "website", "app"]);
const byName = <T extends { name: string }>(a: T, b: T) =>
  a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
const byRecent = <T extends { updatedAt: string }>(a: T, b: T) =>
  b.updatedAt.localeCompare(a.updatedAt);

// ---------------------------------------------------------------- routes

const listDrives = defineOp({
  method: "get",
  path: "/api/workspaces/{ws}/drives",
  operationId: "listDrives",
  summary: "List drives in this workspace",
  tags: ["Pages"],
  access: "user",
  description:
    "Your Personal Drive is primary. Workspace owners and admins can view every drive, including other members’ Personal Drives and private pages. Other Personal Drives include the owner in the display name and have read-only access. Accessible drives include the owner first and up to four active members, with the full count including the owner. Joinable drives hide membership until joined.",
  cli: "drives list",
  request: { params: wsParam, query: OptionalPageQuery },
  responses: {
    200: jsonResponse(
      z.object({
        page: PageMetaSchema,
        drives: z.array(
          z.object({
            id: z.string(),
            name: z.string(),
            owner: Person.optional(),
            members: z.array(Person).max(5),
            memberCount: z.number().int().nonnegative(),
            role: z.enum(["none", "edit", "manage", "view", "comment"]),
            primary: z.boolean(),
            ...driveFlags,
          }),
        ),
      }),
    ),
  },
});
const join = defineOp({
  method: "post",
  path: "/api/workspaces/{ws}/drives/{id}/join",
  operationId: "joinDrive",
  summary: "Join an open drive as an editor",
  tags: ["Pages"],
  access: "user",
  cli: "drives join",
  cliExample: "agenticpages drives join dr_fd_example",
  request: { params: wsParam.extend({ id: idParam("id") }) },
  responses: { 200: jsonResponse(OkSchema) },
});
export function registerPages(api: OpenAPIHono<AppEnv>) {
  api.openapi(listPageRows, async (c) => {
    const { view, folder, page, limit } = c.req.valid("query");
    const ws = await resolveWorkspace(c, c.req.valid("param").ws);
    const db = c.get("db");
    const user = c.get("user");
    const wid = ws.workspace.id;
    const ctx = await directoryAccess(c, ws);
    const visible = ctx
      ? [...ctx.folderParents.keys()].filter((id) => ws.admin || folderRole(ctx, id) !== "none")
      : [];
    if (folder) {
      const valid = ctx
        ? visible.includes(folder)
        : (
            await db
              .select({ id: folders.id })
              .from(folders)
              .where(and(eq(folders.workspaceId, wid), eq(folders.id, folder)))
              .limit(1)
          ).length;
      if (!valid) throw notFound("No such folder");
    }
    const starred = sql<number>`exists (select 1 from stars where user_id=${user.id} and item_type='page' and item_id=${sites.id})`;
    // Apply membership before LIMIT and COUNT. All non-private audiences include active workspace members.
    const archive = view === "archive";
    // Archive stays limited to editors. Exclude read-only roots before counting and paging.
    const permittedFolders =
      archive && ctx
        ? visible.filter((id) =>
            ws.admin ? !ctx.otherPersonal.has(id) : folderRole(ctx, id) === "edit",
          )
        : visible;
    const allowed = ctx
      ? or(
          eq(sites.ownerId, user.id),
          ws.admin ? isNull(sites.folderId) : undefined,
          sql`${sites.folderId} in ${values(permittedFolders)}`,
          archive
            ? undefined
            : or(
                ne(sites.accessLevel, "private"),
                sql`${sites.id} in ${values([...ctx.shareRoles.keys()])}`,
              ),
        )
      : sql`not exists (select 1 from folders f where f.id = ${sites.folderId} and f.personal = 1 and f.owner_id <> ${user.id})`;
    const drive = folder
      ? eq(sites.folderId, folder)
      : or(
          and(isNull(sites.folderId), eq(sites.ownerId, user.id)),
          inArray(
            sites.folderId,
            db
              .select({ id: folders.id })
              .from(folders)
              .where(
                and(
                  eq(folders.workspaceId, wid),
                  eq(folders.ownerId, user.id),
                  sql`${folders.personal} = 1 AND ${folders.kind} = 'drive'`,
                ),
              ),
          ),
        );
    const where = and(
      eq(sites.workspaceId, wid),
      eq(sites.status, "active"),
      allowed,
      archive ? isNotNull(sites.archivedAt) : isNull(sites.archivedAt),
      view === "starred" ? starred : undefined,
      view === "all" ? drive : undefined,
    );
    const [rows, [total]] = await Promise.all([
      db
        .select({ ...rowFields, starred })
        .from(sites)
        .where(where)
        .orderBy(desc(sites.updatedAt), sites.id)
        .limit(limit)
        .offset((page - 1) * limit),
      db.select({ n: count() }).from(sites).where(where),
    ]);
    const pages = rows.flatMap((s) => {
      const role = ctx ? roleFor(ctx, s) : "manage";
      if (!ws.admin && s.folderId && ctx?.otherPersonal.has(s.folderId)) s.folderId = null;
      return role === "none"
        ? []
        : [pageRow(c, s, role, Boolean(s.starred), ws.workspace.workspaceSubdomain)];
    });
    return c.json({ pages, page: pageMeta(total!.n, page, limit) }, 200);
  });

  api.openapi(getPageMetric, async (c) => {
    const { ws: ref, metric } = c.req.valid("param");
    const requested = [...new Set(c.req.valid("query").ids.split(","))];
    const ws = await resolveWorkspace(c, ref);
    const db = c.get("db");
    const source = activitySource(ws);
    const [rows, ctx] = await Promise.all([
      db
        .select(accessFields)
        .from(sites)
        .where(
          and(
            eq(sites.workspaceId, ws.workspace.id),
            eq(sites.status, "active"),
            sql`${sites.id} in ${values(requested)}`,
          ),
        ),
      directoryAccess(c, ws, requested),
    ]);
    const allowed = rows
      .map((site) => ({ site, role: ctx ? roleFor(ctx, site) : ("manage" as const) }))
      .filter((r) => r.role !== "none");
    const editors = allowed.filter((r) => atLeast(r.role, "edit")).map((r) => r.site.id);
    if (metric === "owners") {
      if (allowed.length === 0) return c.json({ source, items: [] }, 200);
      const people = await db
        .select({
          id: users.id,
          email: users.email,
          firstName: users.firstName,
          lastName: users.lastName,
          profileImageUrl: users.profileImageUrl,
        })
        .from(users)
        .where(sql`${users.id} in ${values(allowed.map((r) => r.site.ownerId))}`);
      const owners = new Map(people.map((u) => [u.id, u]));
      const items = allowed.map(({ site }) => ({
        id: site.id,
        owner: person(owners.get(site.ownerId), site.ownerId),
      }));
      return c.json({ source, items }, 200);
    }
    const ids =
      metric === "guests" || metric === "open-comments" ? allowed.map((r) => r.site.id) : editors;
    const items =
      ids.length > 0
        ? await pageCounts(
            c.env.DB,
            ws.workspace,
            metric,
            ids,
            editors,
            source,
            c.get("user").email.toLowerCase(),
          )
        : [];
    return c.json({ source, items }, 200);
  });

  api.openapi(listDrives, async (c) => {
    const ws = await resolveWorkspace(c, c.req.valid("param").ws);
    const db = c.get("db");
    const userId = c.get("user").id;
    // Drives have no parent, so one direct grant lookup covers all inherited roles.
    const rows = await db
      .select({
        drive: folders,
        grant: folderMembers.role,
        owner: {
          id: users.id,
          email: users.email,
          firstName: users.firstName,
          lastName: users.lastName,
          profileImageUrl: users.profileImageUrl,
        },
      })
      .from(folders)
      .leftJoin(
        folderMembers,
        and(eq(folderMembers.folderId, folders.id), eq(folderMembers.userId, userId)),
      )
      .leftJoin(users, eq(users.id, folders.ownerId))
      .where(
        and(
          eq(folders.workspaceId, ws.workspace.id),
          eq(folders.kind, "drive"),
          ws.admin ? undefined : or(eq(folders.personal, false), eq(folders.ownerId, userId)),
        ),
      );
    const drives = rows
      .flatMap(({ drive: f, grant, owner }) => {
        const role = folderAccess(
          f,
          userId,
          ws.admin,
          grant === "editor" ? "edit" : grant === "viewer" ? "view" : "none",
        );
        if (role === "none" && (f.personal || !f.id.startsWith("dr_"))) return [];
        const primary = f.personal && f.ownerId === userId;
        // The list label identifies the owner even on older clients. The stored name stays fixed.
        const name = f.personal && !primary ? `${owner?.email || f.ownerId} · ${f.name}` : f.name;
        const ownerView = role === "none" ? undefined : person(owner ?? undefined, f.ownerId);
        const members = ownerView ? [ownerView] : [];
        return [
          {
            id: f.id,
            name,
            primary,
            role,
            ...folderFlags(f, role),
            ...(ownerView ? { owner: ownerView } : {}),
            members,
            memberCount: members.length,
          },
        ];
      })
      .sort(
        (a, b) =>
          Number(b.primary) - Number(a.primary) ||
          a.name.localeCompare(b.name) ||
          a.id.localeCompare(b.id),
      );
    const { items, page } = pageOf(drives, c.req.valid("query"));
    // One bounded lookup for this page. Never expose people on a drive a member has not joined.
    const shared = new Map(
      items.filter((d) => !d.personal && d.role !== "none").map((d) => [d.id, d]),
    );
    if (shared.size > 0) {
      const ids = JSON.stringify([...shared.keys()]);
      type Member = Pick<User, "id" | "email" | "firstName" | "lastName" | "profileImageUrl">;
      const people = await selectRows<Member & { driveId: string; total: number }>(
        db,
        sql`
        WITH ranked AS (
          SELECT fm.folder_id AS "driveId", u.id, u.email, u.first_name AS "firstName", u.last_name AS "lastName",
            u.profile_image_url AS "profileImageUrl", count(*) OVER (PARTITION BY fm.folder_id) AS total,
            row_number() OVER (PARTITION BY fm.folder_id ORDER BY fm.created_at, fm.user_id) AS position
          FROM folder_members fm
          JOIN folders d ON d.id = fm.folder_id AND d.workspace_id = ${ws.workspace.id} AND d.personal = 0
          JOIN users u ON u.id = fm.user_id AND u.deleted_at IS NULL AND u.id <> d.owner_id
          WHERE fm.folder_id IN (SELECT value FROM jsonb_array_elements_text(${ids}))
            AND EXISTS (SELECT 1 FROM workspace_members wm WHERE wm.workspace_id = d.workspace_id
              AND wm.user_id = fm.user_id AND wm.status = 'active')
        )
        SELECT * FROM ranked WHERE position <= 4 ORDER BY "driveId", position`,
      );
      for (const member of people) {
        const drive = shared.get(member.driveId)!;
        drive.memberCount = 1 + Number(member.total);
        drive.members.push(person(member, member.id));
      }
    }
    return c.json({ drives: items, page }, 200);
  });
  api.openapi(join, async (c) => {
    const { ws, id } = c.req.valid("param");
    const access = await resolveWorkspace(c, ws);
    const user = c.get("user");
    if (await joinDrive(c.get("db"), access.workspace, user, id)) {
      await logActivity(
        c.get("db"),
        access.workspace.id,
        user.email,
        "joined a drive",
        "drive",
        id,
      );
    }
    return c.json({ ok: true as const }, 200);
  });
  api.openapi(listPages, async (c) => {
    const q = c.req.valid("query");
    const ws = await resolveWorkspace(c, c.req.valid("param").ws);
    const ctx = await accessFor(c, ws);
    const db = c.get("db");
    const user = c.get("user");
    const view = q.view ?? "all";

    const allFolders = await db
      .select()
      .from(folders)
      .where(eq(folders.workspaceId, ws.workspace.id));
    const visibleFolders = allFolders.filter((f) => roleOnFolder(ctx, f) !== "none");
    const allPages = (
      await db
        .select()
        .from(sites)
        .where(and(eq(sites.workspaceId, ws.workspace.id), eq(sites.status, "active")))
    )
      .map((s) => ({ site: s, role: roleFor(ctx, s) }))
      .filter((r) => r.role !== "none");

    let open: Folder | null = null;
    if (q.folder) {
      open = visibleFolders.find((f) => f.id === q.folder) ?? null;
      if (!open) throw notFound("No such folder");
    }

    const starredRows = await db.select().from(stars).where(eq(stars.userId, user.id));
    const starredIds = new Set(starredRows.map((s) => `${s.itemType}:${s.itemId}`));
    const sharedToMe = (s: Site) =>
      s.ownerId !== user.id &&
      (ctx.shareRoles.has(s.id) ||
        (s.folderId
          ? folderRole(ctx, s.folderId) !== "none" &&
            !allFolders.find((f) => f.id === s.folderId && f.ownerId === user.id)
          : false));
    const myShareCount = new Set(
      (
        await db
          .select({ id: siteShares.siteId })
          .from(siteShares)
          .innerJoin(sites, eq(sites.id, siteShares.siteId))
          .where(and(eq(sites.workspaceId, ws.workspace.id), eq(sites.ownerId, user.id)))
      ).map((r) => r.id),
    );
    const folderHasMembers = new Set(
      (
        await db
          .select({ id: folderMembers.folderId })
          .from(folderMembers)
          .innerJoin(users, and(eq(users.id, folderMembers.userId), isNull(users.deletedAt)))
          .innerJoin(folders, eq(folders.id, folderMembers.folderId))
          .where(eq(folders.workspaceId, ws.workspace.id))
      ).map((r) => r.id),
    );

    let fRows: Folder[] = [];
    let pRows = allPages.filter((r) => !r.site.archivedAt);
    const search = q.q?.toLowerCase();
    if (view === "archive") {
      pRows = allPages.filter((r) => r.site.archivedAt && atLeast(r.role, "edit"));
    } else if (search) {
      fRows = visibleFolders.filter((f) => f.name.toLowerCase().includes(search));
      pRows = pRows.filter(
        (r) => r.site.name.toLowerCase().includes(search) || r.site.subdomain.includes(search),
      );
    } else if (view === "starred") {
      fRows = visibleFolders.filter((f) => starredIds.has(`folder:${f.id}`));
      pRows = pRows.filter((r) => starredIds.has(`page:${r.site.id}`));
    } else if (view === "all") {
      fRows = visibleFolders.filter((f) =>
        open
          ? f.parentId === open.id
          : !f.parentId || !visibleFolders.some((p) => p.id === f.parentId),
      );
      pRows = pRows.filter((r) =>
        open
          ? r.site.folderId === open.id
          : !r.site.folderId ||
            visibleFolders.some(
              (f) =>
                f.personal &&
                f.ownerId === user.id &&
                f.kind === "drive" &&
                f.id === r.site.folderId,
            ) ||
            !visibleFolders.some((f) => f.id === r.site.folderId),
      );
    } else if (view !== "sites") {
      const withMe = view === "shared" || view === "shared-with-me";
      const byMe = view === "shared" || view === "shared-by-me";
      fRows = visibleFolders.filter(
        (f) =>
          (withMe &&
            f.ownerId !== user.id &&
            folderRole(ctx, f.id) !== "none" &&
            !(
              f.parentId && visibleFolders.some((p) => p.id === f.parentId && p.ownerId !== user.id)
            )) ||
          (byMe && f.ownerId === user.id && folderHasMembers.has(f.id)),
      );
      pRows = pRows.filter(
        (r) =>
          (withMe &&
            sharedToMe(r.site) &&
            !(r.site.folderId && fRows.some((f) => f.id === r.site.folderId))) ||
          (byMe &&
            r.site.ownerId === user.id &&
            (myShareCount.has(r.site.id) || r.site.accessLevel !== "private")),
      );
    }

    if (q.mine === "true") {
      fRows = fRows.filter((f) => f.ownerId === user.id);
      pRows = pRows.filter((r) => r.site.ownerId === user.id);
    }
    if (q.type) {
      if (q.type === "folder" || q.type === "drive") {
        fRows = fRows.filter((f) => f.kind === q.type);
        pRows = [];
      } else if (pageKinds.has(q.type)) {
        fRows = [];
        pRows = pRows.filter((r) => r.site.kind === q.type);
      }
    }

    const sort = q.sort === "name" ? byName : byRecent;
    const [folderRows, pageRows, current] = await Promise.all([
      folderItems(c, ctx, fRows),
      pageItems(c, ws, pRows),
      open ? folderItems(c, ctx, [open]) : [],
    ]);
    const outFolders = folderRows.sort(sort);
    const outPages = pageRows.sort(sort);
    const breadcrumb: { id: string; name: string; kind: "folder" | "drive" }[] = [];
    for (
      let f: Folder | undefined = open ?? undefined;
      f;
      f = f.parentId ? visibleFolders.find((p) => p.id === f.parentId) : undefined
    ) {
      breadcrumb.unshift({ id: f.id, name: f.name, kind: f.kind });
    }
    const folder = current[0] ?? null;
    if (q.activity) {
      const scope = outPages.filter((p) => atLeast(p.role, "edit")).map((p) => p.id);
      const source = activitySource(ws);
      const map = await directoryActivity(c.env.DB, ws.workspace.id, scope, source);
      return c.json(
        {
          folder,
          breadcrumb,
          folders: outFolders,
          pages: outPages.map((p) => ({ ...p, activity: map.get(p.id) })),
        },
        200,
      );
    }
    return c.json({ folder, breadcrumb, folders: outFolders, pages: outPages }, 200);
  });

  api.openapi(getDashboard, async (c) => {
    const ws = await resolveWorkspace(c, c.req.valid("param").ws);
    const ctx = await accessFor(c, ws);
    const db = c.get("db");
    const user = c.get("user");
    const all = (
      await db
        .select()
        .from(sites)
        .where(
          and(
            eq(sites.workspaceId, ws.workspace.id),
            eq(sites.status, "active"),
            isNull(sites.archivedAt),
          ),
        )
    )
      .map((s) => ({ site: s, role: roleFor(ctx, s) }))
      .filter((r) => r.role !== "none");
    const mine = all.filter((r) => r.site.ownerId === user.id);
    const mineIds = mine.map((r) => r.site.id);
    const since = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
    const [views] =
      mineIds.length > 0
        ? await db
            .select({ n: sql<number>`coalesce(sum(${pageViewDays.views}), 0)` })
            .from(pageViewDays)
            .where(and(inArray(pageViewDays.siteId, mineIds), sql`${pageViewDays.day} >= ${since}`))
        : [{ n: 0 }];
    const editable = all.filter((r) => atLeast(r.role, "edit")).map((r) => r.site.id);
    const [open] =
      editable.length > 0
        ? await db
            .select({ n: count() })
            .from(comments)
            .where(
              and(
                inArray(comments.siteId, editable),
                isNull(comments.parentId),
                isNull(comments.resolvedAt),
                isNull(comments.deletedAt),
              ),
            )
        : [{ n: 0 }];
    const [starredN] = await db.select({ n: count() }).from(stars).where(eq(stars.userId, user.id));

    const byId = new Map(all.map((r) => [r.site.id, r]));
    const visits = await db
      .select()
      .from(pageVisits)
      .where(eq(pageVisits.email, user.email.toLowerCase()))
      .orderBy(desc(pageVisits.lastAt))
      .limit(30);
    const recentVisits = visits.filter((v) => byId.has(v.siteId)).slice(0, 3);
    const cont = (
      await pageItems(
        c,
        ws,
        recentVisits.map((v) => byId.get(v.siteId)!),
      )
    ).map((p, i) => ({ ...p, lastOpenedAt: recentVisits[i]!.lastAt.toISOString() }));

    const recent =
      editable.length > 0
        ? await db
            .select({ c: comments, name: sites.name })
            .from(comments)
            .innerJoin(sites, eq(sites.id, comments.siteId))
            .where(
              and(
                inArray(comments.siteId, editable),
                isNull(comments.deletedAt),
                sql`${comments.authorEmail} <> ${user.email.toLowerCase()}`,
              ),
            )
            .orderBy(desc(comments.createdAt))
            .limit(3)
        : [];
    const shared = all
      .filter(
        (r) =>
          r.site.ownerId !== user.id &&
          (ctx.shareRoles.has(r.site.id) ||
            (r.site.folderId && folderRole(ctx, r.site.folderId) !== "none")),
      )
      .sort((a, b) => b.site.updatedAt.getTime() - a.site.updatedAt.getTime())
      .slice(0, 4);
    return c.json(
      {
        stats: {
          myPages: mine.length,
          views: Number(views?.n ?? 0),
          openComments: Number(open?.n ?? 0),
          starred: Number(starredN?.n ?? 0),
        },
        continue: cont,
        recentComments: recent.map(({ c: m, name }) => ({
          id: m.id,
          siteId: m.siteId,
          pageName: name,
          authorEmail: m.authorEmail,
          authorName: m.authorName,
          body: m.body,
          createdAt: m.createdAt.toISOString(),
        })),
        shared: await pageItems(c, ws, shared),
      },
      200,
    );
  });

  api.openapi(createFolder, async (c) => {
    const ws = await resolveWorkspace(c, c.req.valid("param").ws);
    const body = c.req.valid("json");
    const db = c.get("db");
    const user = c.get("user");
    checkDriveName(body.name);
    let personal = false;
    let parentId: string | null = null;
    if (body.parentId) {
      if (body.kind === "drive") throw badRequest("A drive sits at the top level", "drive_at_top");
      const parent = await loadFolder(c, body.parentId, "edit");
      if (parent.folder.workspaceId !== ws.workspace.id) throw notFound("No such folder");
      if (parent.folder.kind !== "drive") {
        throw badRequest("Folders can be made inside drives only", "nested_folder");
      }
      parentId = parent.folder.id;
      personal = parent.folder.personal;
    }
    const [{ n } = { n: 0 }] = await db
      .select({ n: count() })
      .from(folders)
      .where(eq(folders.workspaceId, ws.workspace.id));
    if (n >= 2000) throw conflict("A workspace can have up to 2,000 folders", "too_many_folders");
    const [f] = await db
      .insert(folders)
      .values({
        id: body.kind === "drive" ? `dr_${newId("fd")}` : newId("fd"),
        workspaceId: ws.workspace.id,
        parentId,
        personal,
        name: body.name,
        kind: body.kind,
        ownerId: user.id,
      })
      .returning();
    if (!personal) {
      await logActivity(
        db,
        ws.workspace.id,
        user.email,
        `created a ${body.kind}`,
        body.kind,
        f!.id,
        f!.name,
      );
    }
    const ctx = await accessFor(c, ws);
    return c.json({ folder: (await folderItems(c, ctx, [f!]))[0]! }, 201);
  });

  api.openapi(getFolder, async (c) => {
    const { folder, ctx } = await loadFolder(c, c.req.valid("param").id, "view");
    return c.json(
      {
        folder: (await folderItems(c, ctx, [folder]))[0]!,
        members: await folderMemberRows(c.get("db"), folder.id),
      },
      200,
    );
  });

  api.openapi(updateFolder, async (c) => {
    const { folder, ctx } = await loadFolder(c, c.req.valid("param").id, "edit");
    if (folder.personal && folder.kind === "drive") {
      throw conflict("Personal Drive cannot be renamed", "personal_drive");
    }
    checkDriveName(c.req.valid("json").name);
    const [f] = await c
      .get("db")
      .update(folders)
      .set({ name: c.req.valid("json").name })
      .where(eq(folders.id, folder.id))
      .returning();
    return c.json({ folder: (await folderItems(c, ctx, [f!]))[0]! }, 200);
  });

  api.openapi(deleteFolder, async (c) => {
    const id = c.req.valid("param").id;
    const { folder, role } = await loadFolder(c, id, "edit");
    if (folder.personal && folder.kind === "drive") {
      throw conflict("Personal Drive cannot be deleted", "personal_drive");
    }
    // Top-level folders and drives: owner or workspace admin. Folders inside a drive: the drive's editors.
    if (!folder.parentId && role !== "manage") {
      throw forbidden("Only the owner and workspace admins can delete this");
    }
    const db = c.get("db");
    const children = await db
      .select({ id: folders.id })
      .from(folders)
      .where(eq(folders.parentId, folder.id));
    const ids = [folder.id, ...children.map((f) => f.id)];
    // Pages are never lost: they move up to the drive (for a folder in a drive) or the top level.
    await db.update(sites).set({ folderId: folder.parentId }).where(inArray(sites.folderId, ids));
    await db.delete(folders).where(inArray(folders.id, ids));
    if (!folder.personal) {
      await logActivity(
        db,
        folder.workspaceId,
        c.get("user").email,
        `deleted a ${folder.kind}`,
        folder.kind,
        folder.id,
        folder.name,
      );
    }
    return c.json({ ok: true as const }, 200);
  });

  api.openapi(addFolderMember, async (c) => {
    const { folder } = await loadFolder(c, c.req.valid("param").id, "edit");
    requireShareable(folder);
    const { email, role } = c.req.valid("json");
    const db = c.get("db");
    const [m] = await db
      .select({ userId: workspaceMembers.userId })
      .from(workspaceMembers)
      .where(
        and(
          visibleMember,
          eq(workspaceMembers.workspaceId, folder.workspaceId),
          eq(workspaceMembers.email, email),
          eq(workspaceMembers.status, "active"),
        ),
      )
      .limit(1);
    if (!m?.userId) {
      throw badRequest(
        `${email} isn't a member of this workspace. Invite them to the workspace first, or share single pages with them.`,
        "not_a_member",
      );
    }
    if (m.userId === folder.ownerId) {
      throw conflict(`${email} owns this ${folder.kind}`, "already_member");
    }
    const [dup] = await db
      .select({ id: folderMembers.id })
      .from(folderMembers)
      .where(and(eq(folderMembers.folderId, folder.id), eq(folderMembers.userId, m.userId)))
      .limit(1);
    if (dup) throw conflict(`${email} already has access`, "already_member");
    const [row] = await db
      .insert(folderMembers)
      .values({
        id: newId("fm"),
        folderId: folder.id,
        userId: m.userId,
        role,
        addedBy: c.get("user").email,
      })
      .returning();
    await logActivity(
      db,
      folder.workspaceId,
      c.get("user").email,
      `shared a ${folder.kind} with ${email} (${role})`,
      folder.kind,
      folder.id,
      folder.name,
    );
    const members = await folderMemberRows(db, folder.id);
    return c.json({ member: members.find((x) => x.id === row!.id)! }, 201);
  });

  api.openapi(updateFolderMember, async (c) => {
    const { id, memberId } = c.req.valid("param");
    const { folder } = await loadFolder(c, id, "edit");
    const db = c.get("db");
    requireShareable(folder);
    const updated = await db
      .update(folderMembers)
      .set({ role: c.req.valid("json").role })
      .where(and(eq(folderMembers.id, memberId), eq(folderMembers.folderId, folder.id)))
      .returning();
    if (updated.length === 0) throw notFound("No such member");
    return c.json(
      { member: (await folderMemberRows(db, folder.id)).find((x) => x.id === memberId)! },
      200,
    );
  });

  api.openapi(removeFolderMember, async (c) => {
    const { id, memberId } = c.req.valid("param");
    const { folder } = await loadFolder(c, id, "edit");
    const db = c.get("db");
    requireShareable(folder);
    const removed = await db
      .delete(folderMembers)
      .where(and(eq(folderMembers.id, memberId), eq(folderMembers.folderId, folder.id)))
      .returning({ id: folderMembers.id });
    if (removed.length === 0) throw notFound("No such member");
    await db
      .update(sites)
      .set({ viewerEpoch: sql`${sites.viewerEpoch} + 1` })
      .where(eq(sites.folderId, folder.id));
    return c.json({ ok: true as const }, 200);
  });

  api.openapi(addStar, async (c) => {
    const { type, id } = c.req.valid("json");
    const db = c.get("db");
    const user = c.get("user");
    if (type === "folder") await loadFolder(c, id, "view");
    else await requirePage(c, id, "view");
    await db
      .insert(stars)
      .values({ userId: user.id, itemType: type, itemId: id })
      .onConflictDoNothing();
    return c.json({ ok: true as const }, 200);
  });

  api.openapi(removeStar, async (c) => {
    const { type, id } = c.req.valid("param");
    await c
      .get("db")
      .delete(stars)
      .where(
        and(eq(stars.userId, c.get("user").id), eq(stars.itemType, type), eq(stars.itemId, id)),
      );
    return c.json({ ok: true as const }, 200);
  });
}
