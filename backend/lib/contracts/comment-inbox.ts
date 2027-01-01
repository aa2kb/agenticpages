import { defineOp, jsonResponse, z } from "../helpers/openapi";
import { wsParam } from "../services/workspaces";
import { ThreadSchema } from "./comments";

const InboxGroupSchema = z
  .object({
    page: z.object({
      id: z.string(),
      name: z.string(),
      subdomain: z.string(),
      viewerUrl: z.url(),
    }),
    open: z.number().int(),
    total: z.number().int(),
    threads: z.array(ThreadSchema),
  })
  .openapi("CommentGroup");
const commentsInboxResponse200 = z.object({
  stats: z.object({
    open: z.number().int(),
    internal: z.number().int(),
    resolved: z.number().int(),
  }),
  groups: z.array(InboxGroupSchema),
});

export const commentsInbox = defineOp({
  method: "get",
  path: "/api/workspaces/{ws}/comments",
  operationId: "listWorkspaceComments",
  summary: "Comments across your pages",
  description: "Grouped by page, the most recent first. `filter`: open, internal, resolved or all.",
  tags: ["Comments"],
  access: "user",
  cli: "comments inbox",
  cliExample: "agenticpages comments inbox --filter open",
  request: {
    params: wsParam,
    query: z.object({
      filter: z.enum(["open", "internal", "resolved", "all"]).optional(),
      mine: z.enum(["true", "false"]).optional().openapi({ description: "Only pages you own." }),
    }),
  },
  responses: {
    200: jsonResponse(commentsInboxResponse200),
  },
});
