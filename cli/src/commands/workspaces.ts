import { table } from "../output";
import { teamReplies } from "../replies/team";
import type { Command } from "../types";
import { none } from "./empty-message";
import { enc } from "./workspace-options";
import { wsBlock } from "./workspace-summary";

export const workspacesCommands: Command[] = [
  {
    path: "workspaces list",
    summary: "List your workspaces. The current one is marked.",
    ops: ["listWorkspaces"],
    args: [],
    flags: [],
    examples: ["agenticpages workspaces list"],
    async run(ctx) {
      const res = await ctx.api.request("GET", "/api/workspaces", {
        check: teamReplies.workspacesList,
      });
      ctx.out.data(
        res,
        () =>
          table(
            ["", "ID", "NAME", "ROLE", "MEMBERS", "DOMAIN"],
            res.workspaces.map((workspace) => [
              workspace.current ? "*" : "",
              workspace.id,
              workspace.name + (workspace.personal ? " (personal)" : ""),
              workspace.role,
              String(workspace.memberCount ?? "-"),
              workspace.domain ?? "-",
            ]),
            ctx.out.style,
          ),
        () => res.workspaces.map((w) => w.id).join("\n"),
      );
    },
  },
  {
    path: "workspaces joinable",
    summary: "List workspaces you can join with your verified work email.",
    ops: ["listJoinableWorkspaces"],
    args: [],
    flags: [],
    examples: ["agenticpages workspaces joinable"],
    async run(ctx) {
      const res = await ctx.api.request("GET", "/api/workspaces/joinable", {
        check: teamReplies.workspacesJoinable,
      });
      ctx.out.data(
        res,
        () =>
          res.workspaces.length > 0
            ? table(
                ["ID", "NAME", "DOMAIN"],
                res.workspaces.map((w) => [w.id, w.name, w.domain ?? "-"]),
                ctx.out.style,
              )
            : none(ctx, "None. Ask a workspace admin to invite you."),
        () => res.workspaces.map((w) => w.id).join("\n"),
      );
    },
  },
  {
    path: "workspaces create",
    summary: "Create a team workspace. You own it and it becomes your current one.",
    ops: ["createWorkspace"],
    args: [{ name: "name", required: true, description: "Workspace name, e.g. your company." }],
    flags: [],
    examples: ['agenticpages workspaces create "Acme"'],
    async run(ctx) {
      const res = await ctx.api.request("POST", "/api/workspaces", {
        check: teamReplies.workspaceDetail,
        json: { name: ctx.arg("name") },
      });
      ctx.out.data(
        res,
        () => `Created ${res.workspace.name}.\n\n${wsBlock(res.workspace, ctx)}`,
        () => res.workspace.id,
      );
    },
  },
  {
    path: "workspaces get",
    summary: "Show a workspace and its settings.",
    ops: ["getWorkspace"],
    args: [{ name: "workspace", description: "Workspace id. Default: the current one." }],
    flags: [],
    examples: [
      "agenticpages workspaces get",
      "agenticpages workspaces get ws_a1b2c3d4e5f6g7h8 --json",
    ],
    async run(ctx) {
      const res = await ctx.api.request(
        "GET",
        `/api/workspaces/${enc(ctx.optArg("workspace") ?? "current")}`,
        { check: teamReplies.workspaceDetail },
      );
      ctx.out.data(
        res,
        () => wsBlock(res.workspace, ctx),
        () => res.workspace.id,
      );
    },
  },
];
