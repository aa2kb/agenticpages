import { defineOp, idParam, jsonResponse, z } from "../helpers/openapi";
import { OkSchema, OptionalPageQuery, PageMetaSchema } from "../helpers/schemas";
import { wsParam } from "../services/workspaces";
import { Person, driveFlags } from "./directory";

export const listDrivesResponse200 = z.object({
  page: PageMetaSchema,
  drives: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      owner: Person.optional(),
      members: z.array(Person).max(5),
      memberCount: z.number().int().nonnegative(),
      role: z.enum(["none", "edit", "manage", "view", "comment"]),
      primary: z.boolean(),
      ...driveFlags,
    }),
  ),
});

// ---------------------------------------------------------------- routes

export const listDrives = defineOp({
  method: "get",
  path: "/api/workspaces/{ws}/drives",
  operationId: "listDrives",
  summary: "List drives in this workspace",
  tags: ["Pages"],
  access: "user",
  description:
    "Your Personal Drive is primary. Workspace owners and admins can view every drive, including other members’ Personal Drives and private pages. Other Personal Drives include the owner in the display name and have read-only access. Accessible drives include the owner first and up to four active members, with the full count including the owner. Joinable drives hide membership until joined.",
  cli: "drives list",
  request: { params: wsParam, query: OptionalPageQuery },
  responses: {
    200: jsonResponse(listDrivesResponse200),
  },
});

export const join = defineOp({
  method: "post",
  path: "/api/workspaces/{ws}/drives/{id}/join",
  operationId: "joinDrive",
  summary: "Join an open drive as an editor",
  tags: ["Pages"],
  access: "user",
  cli: "drives join",
  cliExample: "agenticpages drives join dr_fd_example",
  request: { params: wsParam.extend({ id: idParam("id") }) },
  responses: { 200: jsonResponse(OkSchema) },
});
