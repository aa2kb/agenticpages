import { defineOp, idParam, jsonBody, jsonResponse, z } from "../helpers/openapi";
import { OkSchema } from "../helpers/schemas";
import { FolderMemberSchema } from "./directory";
import { fdParam } from "./folders";

const MAILBOX_LENGTH = 254;
const addFolderMemberBody = z.object({
  email: z.string().trim().toLowerCase().check(z.email()).max(MAILBOX_LENGTH),
  role: z.enum(["editor", "viewer"]).default("viewer"),
});
const addFolderMemberResponse201 = z.object({ member: FolderMemberSchema });

export const addFolderMember = defineOp({
  method: "post",
  path: "/api/folders/{id}/members",
  operationId: "addFolderMember",
  summary: "Share a folder or drive with a workspace member",
  description:
    "Personal Drive and its folders cannot be shared. For shared drives, editor and viewer roles apply to their folders too.",
  tags: ["Folders"],
  access: "user",
  cli: "folders share",
  cliExample: "agenticpages folders share fd_a1b2c3d4e5f6g7h8 ana@acme.com --role editor",
  request: {
    params: fdParam,
    body: jsonBody(addFolderMemberBody),
  },
  responses: { 201: jsonResponse(addFolderMemberResponse201, "Added") },
});
const updateFolderMemberBody = z.object({ role: z.enum(["editor", "viewer"]) });
const updateFolderMemberResponse200 = z.object({ member: FolderMemberSchema });

export const updateFolderMember = defineOp({
  method: "patch",
  path: "/api/folders/{id}/members/{memberId}",
  operationId: "updateFolderMember",
  summary: "Change a folder member's role",
  tags: ["Folders"],
  access: "user",
  cli: "folders role",
  request: {
    params: fdParam.extend({ memberId: idParam("memberId", "fm_abc123") }),
    body: jsonBody(updateFolderMemberBody),
  },
  responses: { 200: jsonResponse(updateFolderMemberResponse200) },
});

export const removeFolderMember = defineOp({
  method: "delete",
  path: "/api/folders/{id}/members/{memberId}",
  operationId: "removeFolderMember",
  summary: "Stop sharing a folder with someone",
  tags: ["Folders"],
  access: "user",
  cli: "folders unshare",
  request: { params: fdParam.extend({ memberId: idParam("memberId", "fm_abc123") }) },
  responses: { 200: jsonResponse(OkSchema) },
});

const StarBody = z.object({ type: z.enum(["page", "folder"]), id: z.string().max(64) });

export const addStar = defineOp({
  method: "put",
  path: "/api/stars",
  operationId: "addStar",
  summary: "Star a page or folder",
  tags: ["Pages"],
  access: "user",
  cli: "stars add",
  cliExample: "agenticpages stars add st_a1b2c3d4e5f6g7h8",
  request: { body: jsonBody(StarBody) },
  responses: { 200: jsonResponse(OkSchema) },
});

export const removeStar = defineOp({
  method: "delete",
  path: "/api/stars/{type}/{id}",
  operationId: "removeStar",
  summary: "Unstar a page or folder",
  tags: ["Pages"],
  access: "user",
  cli: "stars remove",
  request: {
    params: z.object({
      type: z.enum(["page", "folder"]).openapi({ param: { name: "type", in: "path" } }),
      id: idParam("id"),
    }),
  },
  responses: { 200: jsonResponse(OkSchema) },
});
