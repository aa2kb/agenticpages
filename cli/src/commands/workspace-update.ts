import { teamReplies } from "../replies/team";
import { UsageError } from "../types";
import type { Command, Ctx } from "../types";
import { readLogo } from "./read-logo";
import { settingsFlags } from "./workspace-flags";
import { ws } from "./workspace-id";
import { wsFlag } from "./workspace-options";
import { wsBlock } from "./workspace-summary";

function subdomainChange(ctx: Ctx): {
  workspaceSubdomain: string | undefined;
  confirmSubdomain: string | undefined;
} {
  const workspaceSubdomain = ctx.str("subdomain");
  const confirmSubdomain = ctx.str("confirm-subdomain");
  if (
    workspaceSubdomain !== undefined &&
    (!workspaceSubdomain.trim() ||
      workspaceSubdomain.trim().toLowerCase() !== confirmSubdomain?.trim().toLowerCase())
  ) {
    throw new UsageError(
      "All page links will change. Old links will stop working and the workspace cannot be renamed again for 24 hours.",
      "Repeat the new label with --confirm-subdomain to proceed.",
    );
  }
  if (workspaceSubdomain === undefined && confirmSubdomain !== undefined) {
    throw new UsageError("Include --subdomain with --confirm-subdomain.");
  }
  return { workspaceSubdomain, confirmSubdomain };
}
export const workspaceUpdateCommands: Command[] = [
  {
    path: "workspaces update",
    summary: "Change workspace settings (owners and admins).",
    ops: ["updateWorkspace"],
    args: [],
    flags: [wsFlag, ...settingsFlags],
    examples: [
      "agenticpages workspaces update --no-client-access",
      'agenticpages workspaces update --comment-visibility own --header-label "Acme Inc."',
    ],
    async run(ctx) {
      const vis = ctx.str("comment-visibility");
      if (vis !== undefined && vis !== "all" && vis !== "own") {
        throw new UsageError(`--comment-visibility must be all or own (got "${vis}")`);
      }
      const text = (flag: string): string | null | undefined => {
        const value = ctx.str(flag);
        return value?.trim() === "" ? null : value;
      };
      const { workspaceSubdomain, confirmSubdomain } = subdomainChange(ctx);
      const json = {
        headerLogo: await readLogo(ctx, text("header-logo")),
        headerBackground: text("header-background"),
        headerText: text("header-text"),
        headerAccent: text("header-accent"),
        workspaceSubdomain,
        confirmSubdomain,
        name: ctx.str("name"),
        allowJoin: ctx.bool("allow-join"),
        domainSharing: ctx.bool("domain-sharing"),
        clientAccess: ctx.bool("client-access"),
        analyticsEnabled: ctx.bool("analytics"),
        detailedAnalytics: ctx.bool("detailed-analytics"),
        commentsEnabled: ctx.bool("comments"),
        commentVisibility: vis,
        headerShowName: ctx.bool("header-name"),
        headerLabel: text("header-label"),
        headerNotice: text("header-notice"),
      };
      if (Object.values(json).every((v) => v === undefined)) {
        throw new UsageError(
          "Nothing to change",
          "Pass at least one setting flag. See `agenticpages workspaces update --help`.",
        );
      }
      const res = await ctx.api.request("PATCH", `/api/workspaces/${ws(ctx)}`, {
        check: teamReplies.workspaceDetail,
        json,
      });
      ctx.out.data(res, () => `Updated.\n\n${wsBlock(res.workspace, ctx)}`);
    },
  },
];
