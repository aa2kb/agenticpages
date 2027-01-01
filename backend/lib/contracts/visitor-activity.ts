import { defineOp, idParam, jsonResponse, z } from "../helpers/openapi";
import { wsParam } from "../services/workspaces";

const DEFAULT_LIMIT = 25;
const EMAIL_LENGTH = 320;
const CURSOR_LENGTH = 4096;

export const devices = ["Desktop", "Mobile", "Tablet", "Unknown"] as const;

const period = z.enum(["7", "30", "90"]).default("30");

const source = z.enum(["viewer", "measured"]);

const siteFilter = z.string().min(1).max(64).optional();

const email = z.string().trim().min(3).max(EMAIL_LENGTH).toLowerCase();

export const deviceResult = z.object({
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

export const workspaceDevices = defineOp({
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

export const siteDevices = defineOp({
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

export const event = z.object({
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
const visitorTimelineResponse200 = z.object({
  days: z.number(),
  asOf: z.number(),
  items: z.array(event),
  nextCursor: z.string().nullable(),
});

export const visitorTimeline = defineOp({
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
      limit: z.coerce.number().int().min(1).max(100).default(DEFAULT_LIMIT),
      cursor: z.string().min(1).max(CURSOR_LENGTH).optional(),
    }),
  },
  responses: {
    200: jsonResponse(visitorTimelineResponse200),
  },
});
