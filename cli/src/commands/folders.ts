import { details, table } from "../output";
import { directoryReplies } from "../replies/directory";
import { teamReplies } from "../replies/team";
import type { Command } from "../types";
import { none } from "./empty-message";
import { folderListCommands } from "./folder-list";
import { who } from "./person-name";
import { ws } from "./workspace-id";
import { enc, wsFlag, folderArg } from "./workspace-options";

export const foldersCommands: Command[] = [
  ...folderListCommands,
  {
    path: "folders create",
    summary: "Create a folder or shared drive. The name Personal Drive is reserved.",
    ops: ["createFolder"],
    args: [{ name: "name", required: true, description: "Folder name." }],
    flags: [
      wsFlag,
      { name: "drive", type: "boolean", description: "Create a drive instead of a folder." },
      {
        name: "in",
        type: "string",
        value: "<drive>",
        description: "Drive id to put the folder in.",
      },
    ],
    examples: [
      'agenticpages folders create "Q3 reviews"',
      'agenticpages folders create "Sales" --drive',
      'agenticpages folders create "Decks" --in fd_a1b2c3d4e5f6g7h8',
    ],
    async run(ctx) {
      const res = await ctx.api.request("POST", `/api/workspaces/${ws(ctx)}/folders`, {
        check: directoryReplies.folderDetail,
        json: {
          name: ctx.arg("name"),
          kind: ctx.bool("drive") ? "drive" : "folder",
          parentId: ctx.str("in"),
        },
      });
      ctx.out.data(
        res,
        () => `Created ${res.folder.kind} ${res.folder.name} (${res.folder.id}).`,
        () => res.folder.id,
      );
    },
  },
  {
    path: "folders get",
    summary: "Show a folder or drive and who it is shared with.",
    ops: ["getFolder"],
    args: [folderArg],
    flags: [],
    examples: ["agenticpages folders get fd_a1b2c3d4e5f6g7h8"],
    async run(ctx) {
      const res = await ctx.api.request("GET", `/api/folders/${enc(ctx.arg("folder"))}`, {
        check: directoryReplies.foldersGet,
      });
      const path = (res.breadcrumb ?? []).map(({ name }) => name).join(" / ");
      ctx.out.data(res, () =>
        [
          details(
            [
              ["id", res.folder.id],
              ["name", res.folder.name],
              ["path", path || res.folder.name],
              ["type", res.folder.kind],
              ["owner", who(res.folder.owner)],
              ["your role", res.folder.role],
              ["pages", res.folder.pageCount],
            ],
            ctx.out.style,
          ),
          res.members.length > 0
            ? `\n${table(
                ["ID", "EMAIL", "ROLE"],
                res.members.map((m) => [m.id, m.email, m.role]),
                ctx.out.style,
              )}`
            : none(ctx, "\nNot shared with anyone."),
        ].join("\n"),
      );
    },
  },
  {
    path: "folders rename",
    summary: "Rename a folder or shared drive. Personal Drive has a fixed, reserved name.",
    ops: ["updateFolder"],
    args: [folderArg, { name: "name", required: true, description: "The new name." }],
    flags: [],
    examples: ['agenticpages folders rename fd_a1b2c3d4e5f6g7h8 "Q4 reviews"'],
    async run(ctx) {
      const res = await ctx.api.request("PATCH", `/api/folders/${enc(ctx.arg("folder"))}`, {
        check: directoryReplies.folderDetail,
        json: { name: ctx.arg("name") },
      });
      ctx.out.data(res, () => `Renamed to ${res.folder.name}.`);
    },
  },
  {
    path: "folders delete",
    summary:
      "Delete a folder or shared drive. Its pages move up a level. Personal Drive cannot be deleted.",
    ops: ["deleteFolder"],
    args: [folderArg],
    flags: [],
    examples: ["agenticpages folders delete fd_a1b2c3d4e5f6g7h8 --yes"],
    async run(ctx) {
      await ctx.confirm(`Delete ${ctx.arg("folder")}? Its pages are kept and move up a level.`);
      const res = await ctx.api.request("DELETE", `/api/folders/${enc(ctx.arg("folder"))}`, {
        check: teamReplies.acknowledgement,
      });
      ctx.out.data(res, () => "Deleted.");
    },
  },
];
