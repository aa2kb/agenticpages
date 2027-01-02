import { siteReplies } from "../replies/site";
import { UsageError } from "../types";
import type { Command } from "../types";
import { sid } from "./site-id";
import { siteArg, siteWorkspace, LEVELS } from "./site-options";

export const siteAccessCommands: Command[] = [
  {
    path: "sites access",
    summary: "Choose who can open a page: private, workspace, domain, gated or public.",
    ops: ["setSiteAccess"],
    args: [
      siteArg,
      {
        name: "level",
        required: false,
        description:
          "private (invited people and folder members), workspace (every member), domain (everyone at the work domain), gated (anyone who verifies an email) or public (anyone with the link).",
      },
    ],
    flags: [
      siteWorkspace,
      {
        name: "comments",
        type: "boolean",
        negatable: true,
        description:
          "Allow comments on this page. Use --no-comments to turn them off without changing access.",
      },
      {
        name: "audience-role",
        type: "string",
        value: "<view|comment>",
        description: "What that audience may do. Default: unchanged.",
      },
      {
        name: "comment-visibility",
        type: "string",
        value: "<all|own|workspace>",
        description: "Who sees comments on this page; workspace follows the workspace setting.",
      },
    ],
    examples: [
      "agenticpages sites access my-portfolio --no-comments",
      "agenticpages sites access my-portfolio workspace --audience-role comment",
      "agenticpages sites access my-portfolio public --comment-visibility own",
    ],
    async run(ctx) {
      const level = ctx.optArg("level");
      if (level !== undefined && !LEVELS.includes(level)) {
        throw new UsageError(`<level> must be ${LEVELS.join(", ")} (got "${level}")`);
      }
      const role = ctx.str("audience-role");
      if (role !== undefined && role !== "view" && role !== "comment") {
        throw new UsageError(`--audience-role must be view or comment (got "${role}")`);
      }
      const vis = ctx.str("comment-visibility");
      if (vis !== undefined && !["all", "own", "workspace"].includes(vis)) {
        throw new UsageError(`--comment-visibility must be all, own or workspace (got "${vis}")`);
      }
      const commentsEnabled = ctx.bool("comments");
      if ([level, commentsEnabled, vis, role].every((v) => v === undefined)) {
        throw new UsageError("Choose an access or comment setting");
      }
      const json = {
        accessLevel: level,
        commentsEnabled,
        audienceRole: role,
        commentVisibility: vis === "workspace" ? null : vis,
      };
      const res = await ctx.api.request("PATCH", `/api/sites/${await sid(ctx)}/access`, {
        check: siteReplies.siteDetail,
        json,
      });
      ctx.out.data(
        res,
        () =>
          `${res.site.name} is now ${res.site.accessLevel}. Comments: ${res.site.commentsEnabled ? "on" : "off"}.`,
      );
    },
  },
  {
    path: "sites archive",
    summary: "Archive a page. Its link stops working until you restore it.",
    ops: ["archiveSite"],
    args: [siteArg],
    flags: [siteWorkspace],
    examples: ["agenticpages sites archive my-portfolio"],
    async run(ctx) {
      const res = await ctx.api.request("POST", `/api/sites/${await sid(ctx)}/archive`, {
        check: siteReplies.siteDetail,
      });
      ctx.out.data(
        res,
        () =>
          `Archived ${res.site.name}. \`agenticpages sites restore ${res.site.subdomain}\` brings it back.`,
      );
    },
  },
  {
    path: "sites restore",
    summary: "Restore an archived page, with the same link.",
    ops: ["restoreSite"],
    args: [siteArg],
    flags: [siteWorkspace],
    examples: ["agenticpages sites restore my-portfolio"],
    async run(ctx) {
      const res = await ctx.api.request("POST", `/api/sites/${await sid(ctx)}/restore`, {
        check: siteReplies.siteDetail,
      });
      ctx.out.data(res, () => `Restored ${res.site.name}: ${res.site.viewerUrl}`);
    },
  },
];
