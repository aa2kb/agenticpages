import { headerColor, headerLogo } from "../helpers/branding";
import { ErrorBody, defineOp, jsonBody, jsonResponse, z } from "../helpers/openapi";
import { WorkspaceSchema, wsParam } from "../services/workspaces";

const HEADER_LENGTH = 34;
const LABEL_LENGTH = 63;

const Settings = z.object({
  workspaceSubdomain: z.string().trim().toLowerCase().max(LABEL_LENGTH).optional().openapi({
    description:
      "Workspace address label, unique across the platform. Once every 24 hours. Changes every page link. Does not affect email verification.",
  }),
  confirmSubdomain: z
    .string()
    .trim()
    .toLowerCase()
    .max(LABEL_LENGTH)
    .optional()
    .openapi({ description: "Repeat the new label after confirming the change and 24-hour wait." }),
  headerLogo: headerLogo.optional(),
  headerBackground: headerColor.optional(),
  headerText: headerColor.optional(),
  headerAccent: headerColor.optional(),
  name: z.string().trim().min(1).max(60).optional(),
  allowJoin: z.boolean().optional(),
  domainSharing: z.boolean().optional(),
  clientAccess: z.boolean().optional(),
  detailedAnalytics: z.boolean().optional(),
  analyticsEnabled: z.boolean().optional(),
  commentsEnabled: z.boolean().optional(),
  commentVisibility: z.enum(["all", "own"]).optional(),
  headerShowName: z.boolean().optional(),
  headerLabel: z.string().trim().max(HEADER_LENGTH).nullable().optional(),
  headerNotice: z.string().trim().max(32).nullable().optional(),
});

export const ActivitySchema = z
  .object({
    id: z.string(),
    actorEmail: z.string(),
    action: z.string(),
    targetType: z.string().nullable(),
    targetId: z.string().nullable(),
    targetName: z.string().nullable(),
    createdAt: z.iso.datetime(),
  })
  .openapi("Activity");

export const wsOut = z.object({ workspace: WorkspaceSchema });
const listWorkspacesResponse200 = z.object({ workspaces: z.array(WorkspaceSchema) });

export const listWorkspaces = defineOp({
  method: "get",
  path: "/api/workspaces",
  operationId: "listWorkspaces",
  summary: "List your workspaces",
  tags: ["Workspaces"],
  access: "user",
  cli: "workspaces list",
  cliExample: "agenticpages workspaces list",
  responses: { 200: jsonResponse(listWorkspacesResponse200) },
});
const joinableResponse200 = z.object({
  workspaces: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      domain: z.string(),
      memberCount: z.number().int(),
    }),
  ),
});

export const joinable = defineOp({
  method: "get",
  path: "/api/workspaces/joinable",
  operationId: "listJoinableWorkspaces",
  summary: "Workspaces you can join with your work email",
  description:
    "Workspaces with a verified domain that matches your email and that let colleagues join.",
  tags: ["Workspaces"],
  access: "user",
  cli: "workspaces joinable",
  responses: {
    200: jsonResponse(joinableResponse200),
  },
});
const createWorkspaceBody = z.object({
  name: z.string().trim().min(1).max(60).openapi({ example: "Acme" }),
});

export const createWorkspace = defineOp({
  method: "post",
  path: "/api/workspaces",
  operationId: "createWorkspace",
  summary: "Create a team workspace",
  description: "You become its owner, and it becomes your current workspace.",
  tags: ["Workspaces"],
  access: "user",
  cli: "workspaces create",
  cliExample: 'agenticpages workspaces create "Acme"',
  request: {
    body: jsonBody(createWorkspaceBody),
  },
  responses: { 201: jsonResponse(wsOut, "Created") },
});

export const getWorkspace = defineOp({
  method: "get",
  path: "/api/workspaces/{ws}",
  operationId: "getWorkspace",
  summary: "Get a workspace and its settings",
  tags: ["Workspaces"],
  access: "user",
  cli: "workspaces get",
  cliExample: "agenticpages workspaces get current",
  request: { params: wsParam },
  responses: { 200: jsonResponse(wsOut) },
});

export const updateWorkspace = defineOp({
  method: "patch",
  path: "/api/workspaces/{ws}",
  operationId: "updateWorkspace",
  summary: "Change workspace settings",
  description: "Owners and admins only.",
  tags: ["Workspaces"],
  access: "user",
  cli: "workspaces update",
  cliExample: 'agenticpages workspaces update --header-label "Acme" --comment-visibility own',
  request: { params: wsParam, body: jsonBody(Settings) },
  responses: { 200: jsonResponse(wsOut), 409: jsonResponse(ErrorBody, "Name taken") },
});
