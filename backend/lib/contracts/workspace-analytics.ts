import { defineOp, jsonResponse, z } from "../helpers/openapi";
import { orNull } from "../helpers/or-null";
import { wsParam } from "../services/workspaces";
import { PageRef, Days } from "./visitors";

const FolderRef = z
  .object({ id: z.string(), name: z.string(), kind: z.enum(["folder", "drive"]) })
  .openapi("FolderRef");

export const Series = z.array(
  z.object({
    day: z.string().openapi({ example: "2026-12-22" }),
    views: z.number().int(),
    visitors: z.number().int(),
  }),
);
export const getWorkspaceAnalyticsResponse200 = z.object({
  days: z.number().int(),
  analyticsEnabled: z.boolean().openapi({
    description: "The workspace's setting. When off, no new views and readers are counted.",
  }),
  totals: z.object({
    views: z.number().int(),
    visitors: z.number().int(),
    pages: z.number().int(),
    published: z.number().int().openapi({ description: "Pages created in the period." }),
    comments: z
      .number()
      .int()
      .openapi({ description: "Comments and replies in the period, without internal notes." }),
    replies: z.number().int().openapi({ description: "How many of `comments` are replies." }),
    newReaders: z.number().int().openapi({
      description:
        "Readers outside the team whose first verified visit to the workspace is in the period.",
    }),
    repeatReaders: z.number().int().openapi({
      description:
        "Readers outside the team who visited in the period and also before it. With `newReaders` it adds up to `readerMix.guests`.",
    }),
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
  commentsByFolder: z
    .array(
      z.object({
        folder: orNull(FolderRef),
        threads: z.number().int().openapi({ description: "Threads started in the period." }),
        replies: z.number().int().openapi({ description: "Replies written in the period." }),
        open: z.number().int().openapi({ description: "How many of `threads` are open now." }),
        resolved: z
          .number()
          .int()
          .openapi({ description: "How many of `threads` are resolved now." }),
      }),
    )
    .openapi({
      description:
        "By the folder the page is in. `folder` is null for pages without one. Only folders with comments in the period.",
    }),
});

export const getWorkspaceAnalytics = defineOp({
  method: "get",
  path: "/api/workspaces/{ws}/analytics",
  operationId: "getWorkspaceAnalytics",
  summary: "Workspace analytics",
  description:
    "Views and readers by day, top pages, the team's publishing, who reads (team, guests, anonymous) and comments by page and by folder. Internal notes are never counted. `folder` includes its subfolders. Admins only.",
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
