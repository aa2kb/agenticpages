import { defineOp, jsonResponse, z } from "../helpers/openapi";
import { orNull } from "../helpers/or-null";
import { wsParam } from "../services/workspaces";
import { siteFilter, visitorParams } from "./visitor-params";

export const PageRef = z
  .object({ id: z.string(), name: z.string(), subdomain: z.string(), viewerUrl: z.url() })
  .openapi("PageRef");

export const Days = z.enum(["7", "30", "90"]);

export const VisitorSchema = z
  .object({
    email: z.string(),
    name: z.string().nullable(),
    status: z.enum(["invited", "active"]).openapi({
      description:
        "`active`: opened a page with a verified email, or commented. Also known when analytics is off. `invited`: has an invitation but did neither.",
    }),
    source: z.object({
      type: z.enum(["invited", "verified", "comment"]),
      by: z.string().nullable().openapi({ description: "Who invited them first." }),
      invitedBy: z
        .array(z.string())
        .openapi({ description: "Everyone who invited them, once each, oldest first." }),
    }),
    lastPage: orNull(PageRef),
    sites: z
      .array(z.object({ id: z.string(), name: z.string(), invitedByMe: z.boolean() }))
      .openapi({
        description: "Sites with an invitation, visit or comment, including unopened invitations.",
      }),
    pages: z.number().int().openapi({ description: "Pages opened." }),
    views: z.number().int(),
    comments: z
      .number()
      .int()
      .openapi({ description: "Comments and replies, without internal notes and deleted ones." }),
    lastSeenAt: z.iso.datetime().nullable(),
    firstSeenAt: z.iso.datetime().nullable(),
  })
  .openapi("Visitor");
export const listVisitorsResponse200 = z.object({
  stats: z.object({
    active: z.number().int(),
    invited: z.number().int(),
    pagesViewed: z.number().int(),
    views: z.number().int(),
  }),
  visitors: z.array(VisitorSchema),
});

export const listVisitors = defineOp({
  method: "get",
  path: "/api/workspaces/{ws}/visitors",
  operationId: "listVisitors",
  summary: "People outside the team who read your pages",
  description:
    "Everyone outside the workspace who was invited to a page, verified their email to open one, or commented. With `site`, every number and total counts that page only. Admins only.",
  tags: ["Insights"],
  access: "user",
  cli: "visitors list",
  cliExample: "agenticpages visitors list --status active",
  request: {
    params: wsParam,
    query: z.object({
      status: z.enum(["invited", "active", "all"]).optional(),
      q: z.string().trim().max(100).optional(),
      site: siteFilter,
    }),
  },
  responses: {
    200: jsonResponse(listVisitorsResponse200),
  },
});
export const getVisitorResponse200 = z.object({
  visitor: VisitorSchema,
  pages: z.array(
    z.object({
      page: PageRef,
      views: z.number().int(),
      lastAt: z.iso.datetime().nullable(),
      comments: z.number().int(),
      invitedAt: z.string().nullable(),
      invited: z.boolean(),
      role: z.enum(["view", "comment"]).nullable(),
      firstAt: z.iso.datetime().nullable(),
    }),
  ),
  recentComments: z.array(
    z.object({
      id: z.string(),
      page: PageRef,
      body: z.string(),
      createdAt: z.iso.datetime(),
    }),
  ),
});

export const getVisitor = defineOp({
  method: "get",
  path: "/api/workspaces/{ws}/visitors/{email}",
  operationId: "getVisitor",
  summary: "One visitor's pages and comments",
  description:
    "The visitor's totals, pages and last 10 comments, with the same numbers as the list. Admins only.",
  tags: ["Insights"],
  access: "user",
  cli: "visitors get",
  cliExample: "agenticpages visitors get ana@client.com",
  request: {
    params: visitorParams,
    query: z.object({ site: siteFilter }),
  },
  responses: {
    200: jsonResponse(getVisitorResponse200),
  },
});
