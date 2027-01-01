import { defineOp, jsonResponse, z } from "../helpers/openapi";
import { wsParam } from "../services/workspaces";

const DEFAULT_LIMIT = 25;
const EMAIL_LENGTH = 320;
const CURSOR_LENGTH = 4096;

const groups = [
  "total",
  "day",
  "hour",
  "site",
  "auth",
  "page",
  "version",
  "target",
  "browser",
  "device",
  "platform",
  "country",
  "region",
  "city",
  "language",
  "viewport",
  "source",
  "visitor",
  "session",
  "browserId",
  "timeline",
] as const;

const query = z.object({
  group: z.enum(groups).default("day"),
  days: z.enum(["7", "30", "90"]).default("30"),
  site: z.string().min(1).max(64).optional(),
  folder: z.string().min(1).max(64).optional(),
  visitor: z.string().trim().min(3).max(EMAIL_LENGTH).optional(),
  session: z
    .string()
    .max(24)
    .regex(/^[a-f0-9]{24}$/)
    .optional(),
  limit: z.coerce.number().int().min(1).max(100).default(DEFAULT_LIMIT),
  cursor: z.string().min(1).max(CURSOR_LENGTH).optional(),
});

export const row = z.object({
  key: z.string(),
  label: z.string(),
  views: z.number(),
  verifiedViews: z.number(),
  sessions: z.number(),
  clicks: z.number(),
  clickedViews: z.number(),
  attempts: z.number(),
  successes: z.number(),
  withoutView: z.number(),
  firstAt: z.number(),
  lastAt: z.number(),
  firstView: z.number().nullable(),
  verifiedAt: z.number().nullable(),
  clickRate: z.number().nullable(),
  signInRate: z.number().nullable(),
});
const reportResponse200 = z.object({
  enabled: z.boolean(),
  days: z.number(),
  asOf: z.number(),
  items: z.array(row),
  nextCursor: z.string().nullable(),
});

export const report = defineOp({
  method: "get",
  path: "/api/workspaces/{ws}/reports",
  operationId: "getVisitorReport",
  summary: "Detailed views, clicks and protected sign-ins",
  description:
    "Workspace admins. UTC days including today. Identifiable reports cover up to 30 days. Rates are percentages, null with no denominator. Resume with nextCursor and the same filters.",
  tags: ["Insights"],
  access: "user",
  cli: "analytics report",
  cliExample: "agenticpages analytics report --group site --days 30",
  request: { params: wsParam, query },
  responses: {
    200: jsonResponse(reportResponse200),
  },
});
export type ReportFilters = Omit<z.infer<typeof query>, "cursor" | "limit">;
