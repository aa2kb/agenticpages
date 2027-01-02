import { pageLine, when } from "../output";
import { discussionReplies } from "../replies/discussion";
import type { Command } from "../types";
import { none } from "./empty-message";
import { ws } from "./workspace-id";
import { enc, visitorSite, wsFlag } from "./workspace-options";

export const visitorCommentsCommands: Command[] = [
  {
    path: "visitors comments",
    summary: "One visitor's comments and replies, newest first (admins).",
    ops: ["listVisitorComments"],
    args: [{ name: "email", required: true, description: "The visitor's email." }],
    flags: [
      wsFlag,
      visitorSite,
      { name: "page", type: "number", value: "<n>", description: "Page number." },
      { name: "limit", type: "number", value: "<n>", description: "Rows per page, 1 to 100." },
    ],
    examples: [
      "agenticpages visitors comments ana@client.com",
      "agenticpages visitors comments ana@client.com --site st_a1b2c3d4e5f6g7h8 --json",
    ],
    async run(ctx) {
      const res = await ctx.api.request(
        "GET",
        `/api/workspaces/${ws(ctx)}/visitors/${enc(ctx.arg("email"))}/comments`,
        {
          check: discussionReplies.visitorsComments,
          query: { site: ctx.str("site"), page: ctx.num("page"), limit: ctx.num("limit") },
        },
      );
      const { style } = ctx.out;
      const blocks = res.comments.map((comment) => {
        const kind = comment.parentId === null ? "Comment" : "Reply";
        const place = [comment.page.name, comment.path].filter(Boolean).join(" ");
        const state = comment.resolved ? "resolved" : "open";
        const line = `${kind} on ${place}, ${state} ${style.dim(when(comment.createdAt))}`;
        return `${line}\n  ${comment.body}\n  ${style.dim(comment.url)}`;
      });
      ctx.out.data(
        res,
        () =>
          blocks.length > 0
            ? [...blocks, pageLine(res.page, style)].join("\n")
            : none(ctx, "No comments yet."),
        () => res.comments.map((comment) => comment.id).join("\n"),
      );
    },
  },
];
