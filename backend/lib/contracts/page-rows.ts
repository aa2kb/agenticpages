import { defineOp, jsonResponse, z } from "../helpers/openapi";
import { PageMetaSchema, PageQuery } from "../helpers/schemas";
import { wsParam } from "../services/workspaces";
import { PageItemSchema, Sort, View, searchText } from "./directory";

const DEFAULT_LIMIT = 25;

export const PageRow = z
  .object(
    PageItemSchema.omit({
      activity: true,
      owner: true,
      folderName: true,
      guestCount: true,
      commentCount: true,
      openComments: true,
    }).shape,
  )
  .openapi("PageRow");
const listPageRowsResponse200 = z.object({ pages: z.array(PageRow), page: PageMetaSchema });

export const listPageRows = defineOp({
  method: "get",
  path: "/api/workspaces/{ws}/pages/rows",
  operationId: "listPageRows",
  summary: "List page rows without activity or related records",
  description:
    "Newest updates first. Use sites across drives, all for a folder or your Personal Drive, starred, archive or one of the shared views. `folder`, `q` and `sort` work within the chosen view.",
  tags: ["Pages"],
  access: "user",
  cli: "pages rows",
  cliExample: "agenticpages pages rows --view sites",
  request: {
    params: wsParam,
    query: PageQuery.extend({
      limit: z.coerce.number().int().min(1).max(100).default(DEFAULT_LIMIT),
      view: View.default("all"),
      folder: z
        .string()
        .min(1)
        .max(64)
        .optional()
        .openapi({ description: "Only pages directly in this folder or drive." }),
      q: searchText("Part of a name or address."),
      sort: Sort.default("recent"),
    }),
  },
  responses: { 200: jsonResponse(listPageRowsResponse200) },
});
