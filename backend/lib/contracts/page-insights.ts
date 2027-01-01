import { defineOp, idParam, jsonResponse, z } from "../helpers/openapi";
import { Days } from "./visitors";
import { Series } from "./workspace-analytics";

const DEFAULT_LIMIT = 25;
const CURSOR_LENGTH = 4096;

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
    lastAt: z.iso.datetime(),
  }),
);
const getPageStatsResponse200 = z.union([
  Traffic.extend({ readers: Readers }),
  Traffic,
  z.object({ days: z.number().int(), readers: Readers, nextCursor: z.string().nullable() }),
]);

export const getPageStats = defineOp({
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
        .max(CURSOR_LENGTH)
        .optional()
        .openapi({ description: "Use nextCursor from the previous readers response." }),
      limit: z.coerce
        .number()
        .int()
        .min(1)
        .max(DEFAULT_LIMIT)
        .optional()
        .openapi({ description: "Readers per page, default 25." }),
    }),
  },
  responses: {
    200: jsonResponse(getPageStatsResponse200),
  },
});
