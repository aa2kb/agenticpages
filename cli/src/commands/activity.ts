import { table, when } from "../output";
import { teamReplies } from "../replies/team";
import type { Command } from "../types";
import { none } from "./empty-message";
import { ws } from "./workspace-id";
import { wsFlag } from "./workspace-options";

export const activityCommands: Command[] = [
  {
    path: "activity list",
    summary: "Show the workspace's activity feed (owners and admins).",
    ops: ["listActivity"],
    args: [],
    flags: [
      wsFlag,
      { name: "page", type: "number", value: "<n>", description: "Page number. Default 1." },
      {
        name: "limit",
        type: "number",
        value: "<n>",
        description: "Rows per page, 1 to 100. Default 20.",
      },
    ],
    examples: ["agenticpages activity list --limit 50"],
    async run(ctx) {
      const res = await ctx.api.request("GET", `/api/workspaces/${ws(ctx)}/activity`, {
        check: teamReplies.activityList,
        query: { page: ctx.num("page"), limit: ctx.num("limit") },
      });
      ctx.out.data(res, () =>
        res.activity.length > 0
          ? table(
              ["WHEN", "WHO", "WHAT", "ITEM"],
              res.activity.map((activity) => [
                when(activity.createdAt),
                activity.actorEmail,
                activity.action,
                activity.targetName ?? "-",
              ]),
              ctx.out.style,
            )
          : none(ctx, "No activity yet."),
      );
    },
  },
];
