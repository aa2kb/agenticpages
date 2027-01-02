import { defineOp, idParam, jsonBody, jsonResponse, z } from "../helpers/openapi";
import { OkSchema } from "../helpers/schemas";
import { wsParam } from "../services/workspaces";
import { BreadcrumbSchema, FolderSchema, FolderMemberSchema } from "./directory";

const NAME_LENGTH = 80;

export const fdParam = z.object({ id: idParam("id", "fd_a1b2c3d4e5f6g7h8") });
const createFolderBody = z.object({
  name: z.string().trim().min(1).max(NAME_LENGTH),
  kind: z.enum(["folder", "drive"]).default("folder"),
  parentId: z
    .string()
    .max(64)
    .nullable()
    .optional()
    .openapi({ description: "Drive to put the folder in." }),
});
const createFolderResponse201 = z.object({ folder: FolderSchema });

export const createFolder = defineOp({
  method: "post",
  path: "/api/workspaces/{ws}/folders",
  operationId: "createFolder",
  summary: "Create a folder or drive",
  description:
    "Personal Drive is reserved, ignoring case and extra whitespace. Create a shared drive or a folder at the top level, or a folder inside a drive.",
  tags: ["Folders"],
  access: "user",
  cli: "folders create",
  cliExample: 'agenticpages folders create "Q3 reviews" --drive',
  request: {
    params: wsParam,
    body: jsonBody(createFolderBody),
  },
  responses: { 201: jsonResponse(createFolderResponse201, "Created") },
});
const getFolderResponse200 = z.object({
  folder: FolderSchema,
  members: z.array(FolderMemberSchema),
  breadcrumb: BreadcrumbSchema.openapi({
    description: "The trail to it, outermost first, with only the folders you can open.",
  }),
});

export const getFolder = defineOp({
  method: "get",
  path: "/api/folders/{id}",
  operationId: "getFolder",
  summary: "Get a folder or drive with its members",
  tags: ["Folders"],
  access: "user",
  cli: "folders get",
  request: { params: fdParam },
  responses: {
    200: jsonResponse(getFolderResponse200),
  },
});
const updateFolderBody = z.object({ name: z.string().trim().min(1).max(NAME_LENGTH) });
const updateFolderResponse200 = z.object({ folder: FolderSchema });

export const updateFolder = defineOp({
  method: "patch",
  path: "/api/folders/{id}",
  operationId: "updateFolder",
  summary: "Rename a folder or drive",
  description: "Personal Drive has a fixed, reserved name.",
  tags: ["Folders"],
  access: "user",
  cli: "folders rename",
  cliExample: 'agenticpages folders rename fd_a1b2c3d4e5f6g7h8 "Q4 reviews"',
  request: {
    params: fdParam,
    body: jsonBody(updateFolderBody),
  },
  responses: { 200: jsonResponse(updateFolderResponse200) },
});

export const deleteFolder = defineOp({
  method: "delete",
  path: "/api/folders/{id}",
  operationId: "deleteFolder",
  summary: "Delete a folder or drive",
  description:
    "Personal Drive cannot be deleted. For other folders and drives, pages move up a level (to the drive, or the top level).",
  tags: ["Folders"],
  access: "user",
  cli: "folders delete",
  request: { params: fdParam },
  responses: { 200: jsonResponse(OkSchema) },
});
