import { defineOp, idParam, jsonBody, jsonResponse, z } from "../helpers/openapi";
import { OkSchema } from "../helpers/schemas";

const MAX_PIN_OFFSET = 1_000_000;

const ROOT_MAX = 450;

export const REPLY_MAX = 360;

const AuthorSchema = z.object({
  email: z.string().openapi({
    description:
      "In full for people who can edit the page, and for the author. Others get a shortened address (`a•••@c•••.com`).",
  }),
  name: z.string().nullable(),
  team: z.boolean().openapi({ description: "A member of the page's workspace." }),
  you: z.boolean(),
});

const ReplySchema = z
  .object({
    id: z.string(),
    author: AuthorSchema,
    body: z.string(),
    createdAt: z.iso.datetime(),
    editedAt: z.iso.datetime().nullable(),
  })
  .openapi("CommentReply");

export const ThreadSchema = z
  .object({
    id: z.string().openapi({ example: "cm_a1b2c3d4e5f6g7h8" }),
    siteId: z.string(),
    author: AuthorSchema,
    body: z.string(),
    path: z.string().nullable().openapi({ description: "Page path the comment is about." }),
    pin: z
      .object({
        x: z.number().min(0).max(1).openapi({ description: "Share of the page width." }),
        y: z.number().int().openapi({ description: "Pixels from the top." }),
      })
      .nullable(),
    version: z.number().int().nullable().openapi({
      description: "The page version that was live when it was written. Null for older comments.",
    }),
    internal: z.boolean().openapi({ description: "Only people who can edit the page see it." }),
    resolved: z.boolean(),
    resolvedAt: z.iso.datetime().nullable(),
    replies: z.array(ReplySchema),
    createdAt: z.iso.datetime(),
    editedAt: z.iso.datetime().nullable(),
  })
  .openapi("CommentThread");

const siteParam = z.object({
  id: idParam("id", "st_a1b2c3d4e5f6g7h8").openapi({
    description: "The page's id, or its address label such as `q3-review`.",
  }),
});

const cmParam = z.object({
  id: idParam("id", "cm_a1b2c3d4e5f6g7h8").openapi({
    description: "The id of the thread or reply.",
  }),
});

const Status = z.enum(["open", "resolved", "all"]);
const listCommentsResponse200 = z.object({
  enabled: z.boolean(),
  visibility: z.enum(["all", "own"]),
  hidden: z
    .number()
    .int()
    .openapi({ description: "Deprecated: always 0. Comments you can't see are never reported." }),
  threads: z.array(ThreadSchema),
});

export const listComments = defineOp({
  method: "get",
  path: "/api/sites/{id}/comments",
  operationId: "listComments",
  summary: "List a page's comments",
  description:
    "Threads with their replies, newest first, for anyone who can open the page. You get only the comments that you can see: people who can edit the page see all, " +
    "others never see internal notes, and with visibility `own` they see their own threads and the team's. " +
    "Readers signed in with their email can use it in the page viewer.",
  tags: ["Comments"],
  access: "public",
  cli: "comments list",
  cliExample: "agenticpages comments list q3-review --status open",
  request: {
    params: siteParam,
    query: z.object({
      status: Status.optional().openapi({ description: "Which threads. Default all." }),
    }),
  },
  responses: {
    200: jsonResponse(listCommentsResponse200),
  },
});
const addCommentBody = z.object({
  body: z.string().trim().min(1).max(ROOT_MAX),
  parentId: z
    .string()
    .max(64)
    .optional()
    .openapi({ description: "Id of the thread to reply to (`cm_...`)." }),
  path: z
    .string()
    .max(1024)
    .optional()
    .openapi({ description: "The part of the page that it is about, such as `/pricing`." }),
  pin: z
    .object({
      x: z.number().min(0).max(1).openapi({ description: "Share of the page width, 0 to 1." }),
      y: z
        .number()
        .int()
        .min(0)
        .max(MAX_PIN_OFFSET)
        .openapi({ description: "Pixels from the top." }),
    })
    .optional()
    .openapi({ description: "The place on the page." }),
  internal: z
    .boolean()
    .optional()
    .openapi({ description: "Only people who can edit the page see it. Needs the edit role." }),
});
const addCommentResponse201 = z.object({ thread: ThreadSchema });

export const addComment = defineOp({
  method: "post",
  path: "/api/sites/{id}/comments",
  operationId: "addComment",
  summary: "Comment on a page",
  description: `A new thread (up to ${ROOT_MAX} characters), or a reply with \`parentId\` (up to ${REPLY_MAX}). \`pin\` places it on the page; \`internal\` keeps it to the people who can edit the page, with its replies. You need the comment role on the page.`,
  tags: ["Comments"],
  access: "public",
  cli: "comments add",
  cliExample: 'agenticpages comments add q3-review "Can we add Q2 numbers?" --path /summary',
  request: {
    params: siteParam,
    body: jsonBody(addCommentBody),
  },
  responses: { 201: jsonResponse(addCommentResponse201, "Created") },
});
const updateCommentBody = z.object({
  resolved: z
    .boolean()
    .optional()
    .openapi({ description: "true resolves the thread, false reopens it." }),
  body: z.string().trim().min(1).max(ROOT_MAX).optional(),
});
const updateCommentResponse200 = z.object({ thread: ThreadSchema });

export const updateComment = defineOp({
  method: "patch",
  path: "/api/comments/{id}",
  operationId: "updateComment",
  summary: "Resolve, reopen or edit a comment",
  description:
    "Resolve or reopen a thread (its author or anyone who can edit the page). Edit the text (its author). " +
    "A comment you can't see answers 404, like a missing one.",
  tags: ["Comments"],
  access: "public",
  cli: "comments update",
  cliExample: "agenticpages comments update cm_a1b2c3d4e5f6g7h8 --resolved",
  request: {
    params: cmParam,
    body: jsonBody(updateCommentBody),
  },
  responses: { 200: jsonResponse(updateCommentResponse200) },
});

export const deleteComment = defineOp({
  method: "delete",
  path: "/api/comments/{id}",
  operationId: "deleteComment",
  summary: "Delete a comment",
  description:
    "For its author and the page's managers. Deleting a thread removes its replies. This can't be undone. " +
    "A comment you can't see answers 404, like a missing one.",
  tags: ["Comments"],
  access: "public",
  cli: "comments delete",
  request: { params: cmParam },
  responses: { 200: jsonResponse(OkSchema) },
});
