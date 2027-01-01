import { directoryReplies } from "../replies/directory";
import { teamReplies } from "../replies/team";
import { UsageError } from "../types";
import type { Command } from "../types";
import { enc, folderArg } from "./workspace-options";

export const folderMembersCommands: Command[] = [
  {
    path: "folders share",
    summary:
      "Share a folder or drive with a workspace member. Personal Drive and its folders cannot be shared.",
    ops: ["addFolderMember"],
    args: [
      folderArg,
      { name: "email", required: true, description: "A workspace member's email." },
    ],
    flags: [
      {
        name: "role",
        type: "string",
        value: "<viewer|editor>",
        description: "Their role. Default viewer.",
      },
    ],
    examples: ["agenticpages folders share fd_a1b2c3d4e5f6g7h8 ana@acme.com --role editor"],
    async run(ctx) {
      const role = ctx.str("role") ?? "viewer";
      if (role !== "viewer" && role !== "editor") {
        throw new UsageError(`--role must be viewer or editor (got "${role}")`);
      }
      const res = await ctx.api.request("POST", `/api/folders/${enc(ctx.arg("folder"))}/members`, {
        check: directoryReplies.foldersShare,
        json: { email: ctx.arg("email"), role },
      });
      ctx.out.data(
        res,
        () => `Shared with ${res.member.email} as ${res.member.role} (${res.member.id}).`,
        () => res.member.id,
      );
    },
  },
  {
    path: "folders role",
    summary: "Change someone's role on a folder or drive.",
    ops: ["updateFolderMember"],
    args: [
      folderArg,
      {
        name: "member",
        required: true,
        description: "Folder member id (fm_...) from `folders get`.",
      },
      { name: "role", required: true, description: "viewer or editor." },
    ],
    flags: [],
    examples: ["agenticpages folders role fd_a1b2c3d4e5f6g7h8 fm_a1b2c3d4e5f6g7h8 editor"],
    async run(ctx) {
      const role = ctx.arg("role");
      if (role !== "viewer" && role !== "editor") {
        throw new UsageError(`<role> must be viewer or editor (got "${role}")`);
      }
      const res = await ctx.api.request(
        "PATCH",
        `/api/folders/${enc(ctx.arg("folder"))}/members/${enc(ctx.arg("member"))}`,
        { check: directoryReplies.foldersRole, json: { role } },
      );
      ctx.out.data(res, () => `${res.member.email} is now ${res.member.role}.`);
    },
  },
  {
    path: "folders unshare",
    summary: "Stop sharing a folder or drive with someone.",
    ops: ["removeFolderMember"],
    args: [
      folderArg,
      {
        name: "member",
        required: true,
        description: "Folder member id (fm_...) from `folders get`.",
      },
    ],
    flags: [],
    examples: ["agenticpages folders unshare fd_a1b2c3d4e5f6g7h8 fm_a1b2c3d4e5f6g7h8"],
    async run(ctx) {
      const res = await ctx.api.request(
        "DELETE",
        `/api/folders/${enc(ctx.arg("folder"))}/members/${enc(ctx.arg("member"))}`,
        { check: teamReplies.acknowledgement },
      );
      ctx.out.data(res, () => "Removed.");
    },
  },
];
