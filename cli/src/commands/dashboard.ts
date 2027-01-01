import { details, table, when } from "../output";
import { directoryReplies } from "../replies/directory";
import type { Command } from "../types";
import { who } from "./person-name";
import { ws } from "./workspace-id";
import { wsFlag } from "./workspace-options";

export const dashboardCommands: Command[] = [
  {
    path: "dashboard",
    summary: "Your numbers, pages to continue, recent comments and pages shared with you.",
    ops: ["getDashboard"],
    args: [],
    flags: [wsFlag],
    examples: ["agenticpages dashboard", "agenticpages dashboard --json"],
    async run(ctx) {
      const res = await ctx.api.request("GET", `/api/workspaces/${ws(ctx)}/dashboard`, {
        check: directoryReplies.dashboard,
      });
      ctx.out.data(res, () =>
        [
          details(
            [
              ["my pages", res.stats.myPages],
              ["views (30 days)", res.stats.views],
              ["open comments", res.stats.openComments],
              ["starred", res.stats.starred],
            ],
            ctx.out.style,
          ),
          res.continue.length > 0
            ? `\n${ctx.out.style.bold("Continue")}\n${table(
                ["PAGE", "OPENED"],
                res.continue.map((p) => [p.name, when(p.lastOpenedAt)]),
                ctx.out.style,
              )}`
            : "",
          res.recentComments.length > 0
            ? `\n${ctx.out.style.bold("Recent comments")}\n${res.recentComments.map((m) => `  ${m.authorName ?? m.authorEmail} on ${m.pageName}: ${m.body}`).join("\n")}`
            : "",
          res.shared.length > 0
            ? `\n${ctx.out.style.bold("Shared with you")}\n${table(
                ["PAGE", "OWNER"],
                res.shared.map((p) => [p.name, who(p.owner)]),
                ctx.out.style,
              )}`
            : "",
        ]
          .filter(Boolean)
          .join("\n"),
      );
    },
  },
];
