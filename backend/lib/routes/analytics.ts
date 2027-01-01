import type { OpenAPIHono } from "@hono/zod-openapi";

import { defineOp, idParam, jsonResponse, z } from "../helpers/openapi";
import { weeklyAnalytics } from "../services/analytics";
import { requireSiteAccess } from "../services/sites";
import type { AppEnv } from "../types";

const MAX_WEEKS = 52;
const WeekSchema = z
  .object({
    weekStart: z
      .string()
      .openapi({ example: "2026-12-14", description: "Monday of the week, UTC" }),
    visitors: z.number().int(),
    pageviews: z.number().int(),
    sessions: z.number().int(),
    avgSessionDuration: z.number().openapi({ description: "Seconds" }),
    bounceRate: z.number().openapi({ description: "0 to 1" }),
    syncedAt: z.iso.datetime(),
  })
  .openapi("AnalyticsWeek");

const SummarySchema = z
  .object({
    visitors: z.number().int().nullable(),
    pageviews: z.number().int().nullable(),
    sessions: z.number().int().nullable(),
    avgSessionDuration: z.number().nullable(),
    bounceRate: z.number().nullable(),
    syncedAt: z.iso
      .datetime()
      .nullable()
      .openapi({ description: "Null until the first nightly sync" }),
  })
  .openapi("AnalyticsSummary");

const weeklyOp = defineOp({
  method: "get",
  path: "/api/sites/{id}/analytics/weekly",
  operationId: "getWeeklyAnalytics",
  summary: "Visitors per week",
  tags: ["Analytics"],
  access: "user",
  description: "Numbers are refreshed once a night. Weeks run Monday to Sunday, UTC; oldest first.",
  cli: "analytics weekly",
  cliExample: "agenticpages analytics weekly st_xxx --weeks 12",
  request: {
    params: z.object({ id: idParam("id", "st_a1b2c3d4e5f6g7h8") }),
    query: z.object({ weeks: z.coerce.number().int().min(1).max(MAX_WEEKS).default(12) }),
  },
  responses: {
    200: jsonResponse(
      z
        .object({ enabled: z.boolean(), weeks: z.array(WeekSchema), summary: SummarySchema })
        .openapi("WeeklyAnalytics"),
    ),
  },
});

/** Register the site analytics endpoints. */
export function registerAnalytics(api: OpenAPIHono<AppEnv>): void {
  api.openapi(weeklyOp, async (c) => {
    const site = await requireSiteAccess(c, c.req.valid("param").id);
    const data = await weeklyAnalytics(c.get("db"), site, { weeks: c.req.valid("query").weeks });
    return c.json({ enabled: site.analyticsEnabled, ...data }, 200);
  });
}
