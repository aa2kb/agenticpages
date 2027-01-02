import { defineOp, jsonResponse, z } from "../helpers/openapi";
import { PageMetaSchema, PageQuery } from "../helpers/schemas";
import { siteFilter, visitorParams } from "./visitor-params";
import { PageRef } from "./visitors";

export const VisitorCommentSchema = z
  .object({
    id: z.string().openapi({ example: "cm_a1b2c3d4e5f6g7h8" }),
    threadId: z.string().openapi({ description: "The comment that started the thread." }),
    parentId: z
      .string()
      .nullable()
      .openapi({ description: "The thread a reply belongs to. Null for the first comment." }),
    page: PageRef,
    path: z.string().nullable().openapi({ description: "Page path the thread is about." }),
    body: z.string(),
    resolved: z.boolean().openapi({ description: "Whether the thread is resolved." }),
    createdAt: z.iso.datetime(),
    url: z.url().openapi({ description: "Opens the thread in the page's viewer." }),
  })
  .openapi("VisitorComment");

export const listVisitorCommentsResponse200 = z.object({
  comments: z.array(VisitorCommentSchema),
  page: PageMetaSchema,
});

export const listVisitorComments = defineOp({
  method: "get",
  path: "/api/workspaces/{ws}/visitors/{email}/comments",
  operationId: "listVisitorComments",
  summary: "One visitor's comments and replies",
  description:
    "Newest first. The total equals the visitor's `comments` with the same `site`. Internal notes, replies to them and deleted comments are never included. Admins only.",
  tags: ["Insights"],
  access: "user",
  cli: "visitors comments",
  cliExample: "agenticpages visitors comments ana@client.com --site st_a1b2c3d4e5f6g7h8",
  request: { params: visitorParams, query: PageQuery.extend({ site: siteFilter }) },
  responses: { 200: jsonResponse(listVisitorCommentsResponse200) },
});
