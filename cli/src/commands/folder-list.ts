import { table, when } from "../output";
import { directoryReplies } from "../replies/directory";
import type { Command } from "../types";
import { none } from "./empty-message";
import { listFlags } from "./list-flags";
import { paging } from "./paging";
import { who } from "./person-name";
import { ws } from "./workspace-id";
import { wsFlag } from "./workspace-options";

export const folderListCommands: Command[] = [
  {
    path: "folders list",
    summary: "List folders and drives: the top level, starred or shared.",
    ops: ["listFolders"],
    args: [],
    flags: [
      wsFlag,
      {
        name: "view",
        type: "string",
        value: "<view>",
        description: "all (default), starred, shared, shared-with-me or shared-by-me.",
      },
      {
        name: "parent",
        type: "string",
        value: "<id>",
        description: "Only folders directly in this folder or drive.",
      },
      ...listFlags,
    ],
    examples: [
      "agenticpages folders list",
      "agenticpages folders list --view shared-with-me",
      "agenticpages folders list --parent dr_a1b2c3d4e5f6g7h8 --sort name",
    ],
    async run(ctx) {
      const res = await ctx.api.request("GET", `/api/workspaces/${ws(ctx)}/folders`, {
        check: directoryReplies.foldersList,
        query: {
          view: ctx.str("view"),
          parent: ctx.str("parent"),
          q: ctx.str("search"),
          sort: ctx.str("sort"),
          ...paging(ctx),
        },
      });
      ctx.out.data(
        res,
        () =>
          res.folders.length > 0
            ? `${table(
                ["ID", "NAME", "TYPE", "OWNER", "PAGES", "UPDATED"],
                res.folders.map((folder) => [
                  folder.id,
                  folder.name,
                  folder.kind,
                  who(folder.owner),
                  String(folder.pageCount),
                  when(folder.updatedAt),
                ]),
                ctx.out.style,
              )}\nPage ${res.page.page} of ${res.page.pages}`
            : none(ctx, "No folders."),
        () => res.folders.map(({ id }) => id).join("\n"),
      );
    },
  },
];
