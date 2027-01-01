import { defineOp, idParam, jsonBody, jsonResponse, z } from "../helpers/openapi";
import { orNull } from "../helpers/or-null";
import { OptionalPageQuery, PageMetaSchema } from "../helpers/schemas";

const MAILBOX_LENGTH = 254;

export const ShareSchema = z
  .object({
    id: z.string().openapi({ example: "sh_a1b2c3d4e5f6g7h8" }),
    siteId: z.string(),
    email: z.email().openapi({ example: "friend@example.com" }),
    role: z
      .enum(["view", "comment"])
      .openapi({ description: "view: can open the page. comment: can also comment." }),
    invitedBy: z.string().nullable(),
    createdAt: z.iso.datetime(),
  })
  .openapi("Share");

export const ViewerSchema = z
  .object({
    email: z.email(),
    siteCount: z
      .number()
      .int()
      .openapi({ description: "How many of your sites this email has opened." }),
    lastSite: z.object({ id: z.string(), name: z.string(), host: z.string() }),
    lastVerifiedAt: z.iso.datetime(),
  })
  .openapi("Viewer");

export const siteParam = z.object({ id: idParam("id") });

/** Emails one private site can be shared with. */
export const MAX_SHARES_PER_SITE = 1000;
const listSharesResponse200 = z.object({ shares: z.array(ShareSchema), page: PageMetaSchema });

export const listShares = defineOp({
  method: "get",
  path: "/api/sites/{id}/shares",
  operationId: "listShares",
  summary: "List who a private site is shared with",
  tags: ["Shares"],
  access: "user",
  cli: "shares list",
  cliExample: "agenticpages shares list st_a1b2c3d4e5f6g7h8",
  request: { params: siteParam, query: OptionalPageQuery },
  responses: {
    200: jsonResponse(listSharesResponse200),
  },
});

export const delivery = z.enum(["sent", "failed", "skipped"]);
const sendSharesBody = z.object({
  emails: z
    .array(z.string().trim().toLowerCase().check(z.email()).max(MAILBOX_LENGTH))
    .min(1)
    .max(50),
  role: z.enum(["view", "comment"]).default("comment"),
});
const sendSharesResponse200 = z.object({
  results: z.array(
    z.object({
      email: z.string(),
      status: delivery,
      share: orNull(ShareSchema),
      reason: z.string().nullable(),
    }),
  ),
});

export const sendShares = defineOp({
  method: "post",
  path: "/api/sites/{id}/shares/send",
  operationId: "sendShares",
  summary: "Send or resend personal page invitations",
  description:
    "Managers only. One result per distinct email. Existing access roles are preserved. A failed email can be retried without adding a second share.",
  tags: ["Shares"],
  access: "user",
  cli: "shares send",
  cliExample: "agenticpages shares send my-page anna@example.com lee@example.com",
  request: {
    params: siteParam,
    body: jsonBody(sendSharesBody),
  },
  responses: {
    200: jsonResponse(sendSharesResponse200),
  },
});
const addShareBody = z.object({
  email: z.string().trim().toLowerCase().check(z.email()).max(MAILBOX_LENGTH),
  role: z.enum(["view", "comment"]).default("comment"),
  notify: z.boolean().default(true),
});
const addShareResponse201 = z.object({ share: ShareSchema, delivery });

export const addShare = defineOp({
  method: "post",
  path: "/api/sites/{id}/shares",
  operationId: "addShare",
  summary: "Invite someone to a page",
  description:
    "They can open the page whatever its access level, with their own role. They get an email with the link unless `notify` is false. " +
    "With the workspace's client access off, only members and addresses at its verified domain can be invited.",
  tags: ["Shares"],
  access: "user",
  cli: "shares add",
  cliExample: "agenticpages shares add st_a1b2c3d4e5f6g7h8 friend@example.com --role view",
  request: {
    params: siteParam,
    body: jsonBody(addShareBody),
  },
  responses: { 201: jsonResponse(addShareResponse201, "Created") },
});
