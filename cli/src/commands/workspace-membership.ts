import { teamReplies } from "../replies/team";
import type { Command } from "../types";
import { ws } from "./workspace-id";
import { enc, wsFlag, wsArg } from "./workspace-options";
import { wsBlock } from "./workspace-summary";

export const workspaceMembershipCommands: Command[] = [
  {
    path: "workspaces delete",
    summary: "Delete an empty team workspace (owner only).",
    ops: ["deleteWorkspace"],
    args: [wsArg],
    flags: [],
    examples: ["agenticpages workspaces delete ws_a1b2c3d4e5f6g7h8 --yes"],
    async run(ctx) {
      await ctx.confirm(`Delete workspace ${ctx.arg("workspace")}? Its members lose access.`);
      const res = await ctx.api.request("DELETE", `/api/workspaces/${enc(ctx.arg("workspace"))}`, {
        check: teamReplies.acknowledgement,
      });
      ctx.out.data(res, () => "Deleted.");
    },
  },
  {
    path: "workspaces switch",
    summary: "Make a workspace your current one (for the CLI and the console).",
    ops: ["switchWorkspace"],
    args: [wsArg],
    flags: [],
    examples: ["agenticpages workspaces switch ws_a1b2c3d4e5f6g7h8"],
    async run(ctx) {
      const res = await ctx.api.request(
        "POST",
        `/api/workspaces/${enc(ctx.arg("workspace"))}/switch`,
        { check: teamReplies.workspaceDetail },
      );
      ctx.out.data(
        res,
        () => `Now working in ${res.workspace.name}.`,
        () => res.workspace.id,
      );
    },
  },
  {
    path: "workspaces join",
    summary: "Join a workspace that allows people with your work email.",
    ops: ["joinWorkspace"],
    args: [wsArg],
    flags: [],
    examples: ["agenticpages workspaces join ws_a1b2c3d4e5f6g7h8"],
    async run(ctx) {
      const res = await ctx.api.request(
        "POST",
        `/api/workspaces/${enc(ctx.arg("workspace"))}/join`,
        { check: teamReplies.workspaceDetail },
      );
      ctx.out.data(
        res,
        () => `Joined ${res.workspace.name}.`,
        () => res.workspace.id,
      );
    },
  },
  {
    path: "workspaces leave",
    summary: "Leave a workspace. Your pages stay there.",
    ops: ["leaveWorkspace"],
    args: [wsArg],
    flags: [],
    examples: ["agenticpages workspaces leave ws_a1b2c3d4e5f6g7h8 --yes"],
    async run(ctx) {
      await ctx.confirm(`Leave workspace ${ctx.arg("workspace")}? Your pages stay in it.`);
      const res = await ctx.api.request(
        "POST",
        `/api/workspaces/${enc(ctx.arg("workspace"))}/leave`,
        { check: teamReplies.acknowledgement },
      );
      ctx.out.data(res, () => "You left the workspace.");
    },
  },
  {
    path: "workspaces domain set",
    summary: "Set the workspace's work domain. Prints the DNS record that proves it.",
    ops: ["setWorkspaceDomain"],
    args: [
      {
        name: "domain",
        required: true,
        description: "Your company's email domain, e.g. acme.com.",
      },
    ],
    flags: [wsFlag],
    examples: ["agenticpages workspaces domain set acme.com"],
    async run(ctx) {
      const res = await ctx.api.request("PUT", `/api/workspaces/${ws(ctx)}/domain`, {
        check: teamReplies.workspaceDetail,
        json: { domain: ctx.arg("domain") },
      });
      ctx.out.data(res, () => wsBlock(res.workspace, ctx));
    },
  },
  {
    path: "workspaces domain verify",
    summary: "Check the domain's DNS record now.",
    ops: ["verifyWorkspaceDomain"],
    args: [],
    flags: [wsFlag],
    examples: ["agenticpages workspaces domain verify"],
    async run(ctx) {
      const res = await ctx.api.request("POST", `/api/workspaces/${ws(ctx)}/domain/verify`, {
        check: teamReplies.workspaceDetail,
      });
      ctx.out.data(res, () =>
        res.workspace.domainVerified
          ? `${res.workspace.domain} is verified.`
          : `Not verified yet.\n\n${wsBlock(res.workspace, ctx)}`,
      );
    },
  },
  {
    path: "workspaces domain remove",
    summary: "Remove the work domain.",
    ops: ["removeWorkspaceDomain"],
    args: [],
    flags: [wsFlag],
    examples: ["agenticpages workspaces domain remove --yes"],
    async run(ctx) {
      await ctx.confirm(
        "Remove the work domain? Domain sharing and joining with a work email stop.",
      );
      const res = await ctx.api.request("DELETE", `/api/workspaces/${ws(ctx)}/domain`, {
        check: teamReplies.acknowledgement,
      });
      ctx.out.data(res, () => "Removed.");
    },
  },
];
