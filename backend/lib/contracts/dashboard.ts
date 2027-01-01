import { defineOp, jsonResponse, z } from "../helpers/openapi";
import { wsParam } from "../services/workspaces";

const DEFAULT_LIMIT = 25;
const CURSOR_LENGTH = 4096;

const query = z.object({
  group: z.enum(["day", "site", "threads"]).default("day"),
  days: z.enum(["7", "30", "90"]).default("30"),
  source: z.enum(["viewer", "measured"]).optional(),
  kind: z.enum(["page", "presentation", "website", "app"]).optional(),
  q: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(DEFAULT_LIMIT),
  cursor: z.string().min(1).max(CURSOR_LENGTH).optional(),
});

export const counts = z.object({
  views: z.number(),
  matched: z.number(),
  clicks: z.number().nullable(),
});

export const item = counts.extend({
  key: z.string(),
  label: z.string(),
  kind: z.string().nullable(),
  openThreads: z.number().nullable(),
  page: z.number(),
  presentation: z.number(),
  website: z.number(),
  app: z.number(),
});
const opResponse200 = z.object({
  source: z.enum(["viewer", "measured"]),
  asOf: z.number(),
  days: z.number(),
  total: counts.nullable(),
  previous: counts.nullable(),
  items: z.array(item),
  nextCursor: z.string().nullable(),
});

export const op = defineOp({
  method: "get",
  path: "/api/workspaces/{ws}/dashboard/traffic",
  operationId: "getWorkspaceDashboard",
  summary: "Workspace traffic by day, site or unresolved discussion count",
  description:
    "Admins only. UTC days including today. Measured counts visible views, matched views had a click. Viewer counts opens, matched opens had a known reader, clicks are null. Kinds reflect current site types. Day pages include whole-period totals and the previous period for 7 or 30 days. Threads are currently open discussions created within the period. Use q for site search and nextCursor with identical filters.",
  tags: ["Insights"],
  access: "user",
  cli: "analytics dashboard",
  cliExample: "agenticpages analytics dashboard --days 30 --group site",
  request: { params: wsParam, query },
  responses: {
    200: jsonResponse(opResponse200),
  },
});
export type DashboardFilters = Omit<z.infer<typeof query>, "cursor" | "limit">;
