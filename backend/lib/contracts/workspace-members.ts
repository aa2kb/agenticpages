import { defineOp, idParam, jsonBody, jsonResponse, z } from "../helpers/openapi";
import { OkSchema, OptionalPageQuery, PageMetaSchema, PageQuery } from "../helpers/schemas";
import { MemberSchema, wsParam } from "../services/workspaces";
import { ActivitySchema } from "./workspace-settings";

const MAILBOX_LENGTH = 254;
const listMembersResponse200 = z.object({ members: z.array(MemberSchema), page: PageMetaSchema });

export const listMembers = defineOp({
  method: "get",
  path: "/api/workspaces/{ws}/members",
  operationId: "listMembers",
  summary: "List members and invitations",
  description: "Owners and admins only.",
  tags: ["Members"],
  access: "user",
  cli: "members list",
  cliExample: "agenticpages members list --workspace current",
  request: { params: wsParam, query: OptionalPageQuery },
  responses: {
    200: jsonResponse(listMembersResponse200),
  },
});
const inviteMembersBody = z.object({
  emails: z
    .array(z.string().trim().toLowerCase().check(z.email()).max(MAILBOX_LENGTH))
    .min(1)
    .max(50),
  role: z.enum(["admin", "member"]).default("member"),
});
const inviteMembersResponse201 = z.object({
  members: z.array(MemberSchema),
  skipped: z.array(z.object({ email: z.string(), reason: z.string() })),
});

export const inviteMembers = defineOp({
  method: "post",
  path: "/api/workspaces/{ws}/members",
  operationId: "inviteMembers",
  summary: "Invite people to the workspace",
  description:
    "Owners and admins only. Each person gets an email; they join when they sign in with that address. With client access off, only addresses at the verified domain can be invited.",
  tags: ["Members"],
  access: "user",
  cli: "members invite",
  cliExample: "agenticpages members invite ana@acme.com ben@acme.com --role admin",
  request: {
    params: wsParam,
    body: jsonBody(inviteMembersBody),
  },
  responses: {
    201: jsonResponse(inviteMembersResponse201, "Invited"),
  },
});
const updateMemberBody = z.object({ role: z.enum(["admin", "member"]) });
const updateMemberResponse200 = z.object({ member: MemberSchema });

export const updateMember = defineOp({
  method: "patch",
  path: "/api/workspaces/{ws}/members/{memberId}",
  operationId: "updateMember",
  summary: "Change a member's role",
  tags: ["Members"],
  access: "user",
  cli: "members role",
  cliExample: "agenticpages members role wm_a1b2c3d4e5f6g7h8 admin",
  request: {
    params: wsParam.extend({ memberId: idParam("memberId", "wm_abc123") }),
    body: jsonBody(updateMemberBody),
  },
  responses: { 200: jsonResponse(updateMemberResponse200) },
});

export const removeMember = defineOp({
  method: "delete",
  path: "/api/workspaces/{ws}/members/{memberId}",
  operationId: "removeMember",
  summary: "Remove a member or cancel an invitation",
  description: "Their pages stay in the workspace.",
  tags: ["Members"],
  access: "user",
  cli: "members remove",
  request: { params: wsParam.extend({ memberId: idParam("memberId", "wm_abc123") }) },
  responses: { 200: jsonResponse(OkSchema) },
});
const listActivityResponse200 = z.object({
  activity: z.array(ActivitySchema),
  page: PageMetaSchema,
});

export const listActivity = defineOp({
  method: "get",
  path: "/api/workspaces/{ws}/activity",
  operationId: "listActivity",
  summary: "The workspace's activity feed",
  description: "Owners and admins only. Newest first.",
  tags: ["Workspaces"],
  access: "user",
  cli: "activity list",
  cliExample: "agenticpages activity list --limit 50",
  request: { params: wsParam, query: PageQuery },
  responses: {
    200: jsonResponse(listActivityResponse200),
  },
});
