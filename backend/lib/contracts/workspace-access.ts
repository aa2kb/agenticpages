import { defineOp, idParam, jsonBody, jsonResponse, z } from "../helpers/openapi";
import { OkSchema } from "../helpers/schemas";
import { WorkspaceSchema, wsParam } from "../services/workspaces";
import { wsOut } from "./workspace-settings";

const HOST_LENGTH = 253;

export const deleteWorkspace = defineOp({
  method: "delete",
  path: "/api/workspaces/{ws}",
  operationId: "deleteWorkspace",
  summary: "Delete an empty team workspace",
  description: "Owner only. Move or delete its pages first. A personal workspace can't be deleted.",
  tags: ["Workspaces"],
  access: "user",
  cli: "workspaces delete",
  request: { params: wsParam },
  responses: { 200: jsonResponse(OkSchema) },
});

export const switchWorkspace = defineOp({
  method: "post",
  path: "/api/workspaces/{ws}/switch",
  operationId: "switchWorkspace",
  summary: "Make a workspace your current one",
  tags: ["Workspaces"],
  access: "user",
  cli: "workspaces switch",
  cliExample: "agenticpages workspaces switch ws_a1b2c3d4e5f6g7h8",
  request: { params: wsParam },
  responses: { 200: jsonResponse(wsOut) },
});

export const joinWorkspace = defineOp({
  method: "post",
  path: "/api/workspaces/{ws}/join",
  operationId: "joinWorkspace",
  summary: "Join a workspace with your work email",
  tags: ["Workspaces"],
  access: "user",
  cli: "workspaces join",
  request: { params: z.object({ ws: idParam("ws", "ws_a1b2c3d4e5f6g7h8") }) },
  responses: { 200: jsonResponse(wsOut) },
});

export const leaveWorkspace = defineOp({
  method: "post",
  path: "/api/workspaces/{ws}/leave",
  operationId: "leaveWorkspace",
  summary: "Leave a workspace",
  description: "Your pages stay in the workspace. The owner can't leave.",
  tags: ["Workspaces"],
  access: "user",
  cli: "workspaces leave",
  request: { params: wsParam },
  responses: { 200: jsonResponse(OkSchema) },
});
const setDomainBody = z.object({
  domain: z.string().trim().toLowerCase().max(HOST_LENGTH).openapi({ example: "acme.com" }),
});

export const setDomain = defineOp({
  method: "put",
  path: "/api/workspaces/{ws}/domain",
  operationId: "setWorkspaceDomain",
  summary: "Set the workspace's work domain",
  description: "Returns the DNS TXT record to add. Then call verify. Owners and admins only.",
  tags: ["Workspaces"],
  access: "user",
  cli: "workspaces domain set",
  cliExample: "agenticpages workspaces domain set acme.com",
  request: {
    params: wsParam,
    body: jsonBody(setDomainBody),
  },
  responses: { 200: jsonResponse(wsOut) },
});
const verifyDomainResponse200 = z.object({
  workspace: WorkspaceSchema,
  verified: z.boolean(),
  message: z.string(),
});

export const verifyDomain = defineOp({
  method: "post",
  path: "/api/workspaces/{ws}/domain/verify",
  operationId: "verifyWorkspaceDomain",
  summary: "Check the domain's DNS record",
  tags: ["Workspaces"],
  access: "user",
  cli: "workspaces domain verify",
  request: { params: wsParam },
  responses: {
    200: jsonResponse(verifyDomainResponse200),
  },
});

export const removeDomain = defineOp({
  method: "delete",
  path: "/api/workspaces/{ws}/domain",
  operationId: "removeWorkspaceDomain",
  summary: "Remove the work domain",
  description: "Domain sharing and joining stop working.",
  tags: ["Workspaces"],
  access: "user",
  cli: "workspaces domain remove",
  request: { params: wsParam },
  responses: { 200: jsonResponse(wsOut) },
});
