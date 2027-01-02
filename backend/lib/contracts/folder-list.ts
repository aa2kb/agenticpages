import { defineOp, jsonResponse, z } from "../helpers/openapi";
import { PageMetaSchema, PageQuery } from "../helpers/schemas";
import { wsParam } from "../services/workspaces";
import { FolderSchema, Sort, searchText } from "./directory";

const DEFAULT_LIMIT = 25;
const listFoldersResponse200 = z.object({ folders: z.array(FolderSchema), page: PageMetaSchema });

export const listFolders = defineOp({
  method: "get",
  path: "/api/workspaces/{ws}/folders",
  operationId: "listFolders",
  summary: "List folders and drives",
  description:
    "Folders and drives you can open, newest updates first. Without `view` and `parent` it gives the top level, or with `q` it searches everywhere. The shared views also list folders inside a shared drive.",
  tags: ["Folders"],
  access: "user",
  cli: "folders list",
  cliExample: "agenticpages folders list --view shared-with-me",
  request: {
    params: wsParam,
    query: PageQuery.extend({
      limit: z.coerce.number().int().min(1).max(100).default(DEFAULT_LIMIT),
      view: z
        .enum(["all", "starred", "shared", "shared-with-me", "shared-by-me"])
        .default("all")
        .openapi({ description: "Which folders. The shared views work as in the page list." }),
      parent: z
        .string()
        .min(1)
        .max(64)
        .optional()
        .openapi({ description: "Only folders directly in this folder or drive." }),
      q: searchText("Part of a name."),
      sort: Sort.default("recent"),
    }),
  },
  responses: { 200: jsonResponse(listFoldersResponse200) },
});
