import { defineOp, jsonResponse, z } from "../helpers/openapi";
import { orNull } from "../helpers/or-null";
import { PageMetaSchema, PageQuery } from "../helpers/schemas";
import { siteActivity } from "../services/directory-activity";
import { pageMetric } from "../services/page-metrics";
import { wsParam } from "../services/workspaces";
import { Person, PageItemSchema, FolderSchema, View, ItemType } from "./directory";

const DEFAULT_LIMIT = 25;
const listPagesResponse200 = z.object({
  folder: orNull(FolderSchema).openapi({
    description: "The open folder, when `folder` is given.",
  }),
  breadcrumb: z.array(
    z.object({ id: z.string(), name: z.string(), kind: z.enum(["folder", "drive"]) }),
  ),
  folders: z.array(FolderSchema),
  pages: z.array(PageItemSchema),
});

export const listPages = defineOp({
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
    200: jsonResponse(listPagesResponse200),
  },
});

export const PageRow = z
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
const listPageRowsResponse200 = z.object({ pages: z.array(PageRow), page: PageMetaSchema });

export const listPageRows = defineOp({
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
      limit: z.coerce.number().int().min(1).max(100).default(DEFAULT_LIMIT),
      view: z.enum(["sites", "all", "archive", "starred"]).default("all"),
      folder: z.string().min(1).max(64).optional(),
    }),
  },
  responses: { 200: jsonResponse(listPageRowsResponse200) },
});

const IDS_LENGTH = 6499;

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
const getPageMetricResponse200 = z.object({
  source: siteActivity.shape.source,
  items: z.array(metricItem),
});

export const getPageMetric = defineOp({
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
        .max(IDS_LENGTH)
        .regex(/^[A-Za-z0-9_-]{1,64}(,[A-Za-z0-9_-]{1,64}){0,99}$/)
        .openapi({ description: "One to 100 comma-separated page IDs." }),
    }),
  },
  responses: {
    200: jsonResponse(getPageMetricResponse200),
  },
});
const getDashboardResponse200 = z.object({
  stats: z.object({
    myPages: z.number().int(),
    views: z.number().int().openapi({ description: "Views of your pages in the last 30 days." }),
    openComments: z.number().int(),
    starred: z.number().int(),
  }),
  continue: z.array(PageItemSchema.extend({ lastOpenedAt: z.iso.datetime() })),
  recentComments: z.array(
    z.object({
      id: z.string(),
      siteId: z.string(),
      pageName: z.string(),
      authorEmail: z.string(),
      authorName: z.string().nullable(),
      body: z.string(),
      createdAt: z.iso.datetime(),
    }),
  ),
  shared: z.array(PageItemSchema),
});

export const getDashboard = defineOp({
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
    200: jsonResponse(getDashboardResponse200),
  },
});
export type MetricItem = z.infer<typeof metricItem>;
