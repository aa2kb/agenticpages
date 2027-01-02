import { ErrorBody, defineOp, jsonBody, jsonResponse, z } from "../helpers/openapi";
import { OkSchema } from "../helpers/schemas";
import { MeSchema } from "./viewer";

const INVITE_TOKEN_LENGTH = 43;
const CODE_LENGTH = 6;
const LABEL_LENGTH = 63;
const NAME_LENGTH = 80;
const EMAIL_LENGTH = 320;

export const emailImage = defineOp({
  method: "get",
  path: "/api/reader/open.gif",
  operationId: "getInviteImage",
  summary: "Load the invitation image",
  tags: ["Viewer"],
  access: "public",
  noCli: "Mail client image only. Never signs in or consumes the invitation.",
  request: { query: z.object({ key: z.string().max(INVITE_TOKEN_LENGTH).optional() }) },
  responses: {
    200: {
      description: "Transparent pixel",
      content: { "image/gif": { schema: z.string().openapi({ format: "binary" }) } },
    },
  },
});

export const openInvite = defineOp({
  method: "get",
  path: "/api/reader/invite",
  operationId: "openPageInvite",
  summary: "Open a personal page invitation",
  tags: ["Viewer"],
  access: "public",
  noCli: "Browser landing page for a personal email link.",
  responses: {
    200: { description: "Page sign-in", content: { "text/html": { schema: z.string() } } },
  },
});
const inviteToken = z
  .string()
  .length(INVITE_TOKEN_LENGTH)
  .regex(/^[a-zA-Z0-9_-]{43}$/);
const useInviteBody = z.object({
  token: inviteToken,
  code: z
    .string()
    .trim()
    .length(CODE_LENGTH)
    .regex(/^\d{6}$/)
    .optional()
    .openapi({ description: "The 6-digit code we emailed to the invited address." }),
});
const useInviteResponse200 = z.object({ viewerUrl: z.url() });
const useInviteResponse403 = ErrorBody.extend({
  email: z.string().optional().openapi({
    example: "a•••@e•••.com",
    description: "With `code_required`: the invited address, masked. The code goes there.",
  }),
});

export const useInvite = defineOp({
  method: "post",
  path: "/api/reader/invite",
  operationId: "redeemPageInvite",
  summary: "Use a personal invitation once",
  description:
    "Opens the page for a browser signed in with the invited email. Any other browser also needs the code from `POST /api/reader/invite/code`: without it the answer is 403 `code_required` and the link stays unused.",
  tags: ["Viewer"],
  access: "public",
  noCli: "Sets a page-only browser cookie. CLI users sign in with agenticpages login.",
  request: {
    body: jsonBody(useInviteBody),
  },
  responses: {
    200: jsonResponse(useInviteResponse200),
    403: jsonResponse(useInviteResponse403, "Not allowed, or `code_required`"),
  },
});
const sendInviteCodeBody = z.object({ token: inviteToken });

export const sendInviteCode = defineOp({
  method: "post",
  path: "/api/reader/invite/code",
  operationId: "sendPageInviteCode",
  summary: "Email the code for a personal invitation",
  description:
    "Sends a 6-digit code (10 minutes) to the invited address only. It never goes to another address.",
  tags: ["Viewer"],
  access: "public",
  noCli:
    "Browser step of a personal email link; readers have no API key. CLI users sign in with `agenticpages login`.",
  request: { body: jsonBody(sendInviteCodeBody) },
  responses: { 200: jsonResponse(OkSchema) },
});
const readerSendCodeBody = z.object({
  email: z.string().trim().max(EMAIL_LENGTH),
  label: z.string().max(LABEL_LENGTH).optional(),
});

export const readerSendCode = defineOp({
  method: "post",
  path: "/api/reader/send-code",
  operationId: "readerSendCode",
  summary: "Email a reader sign-in code",
  description:
    "For people without an account who open a shared page in the viewer. Sends a 6-digit code (10 minutes).",
  tags: ["Viewer"],
  access: "public",
  noCli:
    "Browser sign-in for readers without an account. CLI users sign in with `agenticpages login`.",
  request: {
    body: jsonBody(readerSendCodeBody),
  },
  responses: { 200: jsonResponse(OkSchema) },
});
const readerVerifyBody = z.object({
  email: z.string().trim().max(EMAIL_LENGTH),
  code: z.string().trim().max(10),
  name: z.string().trim().max(NAME_LENGTH).optional(),
});
const readerVerifyResponse200 = z.object({ me: MeSchema });

export const readerVerify = defineOp({
  method: "post",
  path: "/api/reader/verify",
  operationId: "readerVerify",
  summary: "Check a reader code and sign in",
  tags: ["Viewer"],
  access: "public",
  noCli:
    "Browser sign-in for readers without an account. CLI users sign in with `agenticpages login`.",
  request: {
    body: jsonBody(readerVerifyBody),
  },
  responses: { 200: jsonResponse(readerVerifyResponse200) },
});

export const readerLogout = defineOp({
  method: "post",
  path: "/api/reader/logout",
  operationId: "readerLogout",
  summary: "Sign a reader out",
  description: "Ends the reader session on every device.",
  tags: ["Viewer"],
  access: "public",
  noCli:
    "Browser sign-out for readers without an account. `agenticpages logout` signs the CLI out.",
  responses: { 200: jsonResponse(OkSchema) },
});
const readerMeResponse200 = z.object({ me: MeSchema });

export const readerMe = defineOp({
  method: "get",
  path: "/api/reader/me",
  operationId: "readerMe",
  summary: "Who is reading",
  tags: ["Viewer"],
  access: "public",
  noCli:
    "Browser identity for readers without an account. `agenticpages whoami` shows the CLI's user.",
  responses: { 200: jsonResponse(readerMeResponse200) },
});
