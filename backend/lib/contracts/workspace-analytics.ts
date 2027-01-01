import { defineOp, jsonResponse, z } from "../helpers/openapi";
import { wsParam } from "../services/workspaces";
import { PageRef, Days } from "./visitors";

export const Series = z.array(
  z.object({
    day: z.string().openapi({ example: "2026-12-22" }),
    views: z.number().int(),
    visitors: z.number().int(),
  }),
);
export const getWorkspaceAnalyticsResponse200 = z.object({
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
});

export const getWorkspaceAnalytics = defineOp({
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
    200: jsonResponse(getWorkspaceAnalyticsResponse200),
  },
});
