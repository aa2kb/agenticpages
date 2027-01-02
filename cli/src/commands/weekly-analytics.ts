import { table, when } from "../output";
import { contentReplies } from "../replies/content";
import type { Command } from "../types";
import { sid } from "./site-id";
import { siteArg, siteWorkspace } from "./site-options";

const displayCount = (value: number | null): string => (value === null ? "-" : String(value));
export const weeklyAnalyticsCommands: Command[] = [
  {
    path: "analytics weekly",
    summary: "Visitors per week for a site.",
    ops: ["getWeeklyAnalytics"],
    args: [siteArg],
    flags: [
      siteWorkspace,
      {
        name: "weeks",
        type: "number",
        value: "<n>",
        description: "How many weeks, 1 to 52. Default 12.",
      },
    ],
    examples: ["agenticpages analytics weekly my-portfolio --weeks 12"],
    async run(ctx) {
      const res = await ctx.api.request("GET", `/api/sites/${await sid(ctx)}/analytics/weekly`, {
        check: contentReplies.analyticsWeekly,
        query: { weeks: ctx.num("weeks") },
      });
      ctx.out.data(res, () => {
        if (!res.enabled) {
          return ctx.out.style.dim(
            "Analytics are off for this site. Turn them on with `agenticpages sites update <site> --analytics`.",
          );
        }
        return [
          table(
            ["WEEK", "VISITORS", "PAGEVIEWS", "SESSIONS"],
            res.weeks.map((week) => [
              week.weekStart,
              displayCount(week.visitors),
              displayCount(week.pageviews),
              displayCount(week.sessions),
            ]),
            ctx.out.style,
          ),
          ctx.out.style.dim(`Updated nightly. Last sync: ${when(res.summary.syncedAt)}.`),
        ].join("\n");
      });
    },
  },
];
