import { analyticsReplies } from "../replies/analytics";
import type { Command } from "../types";
import { ws } from "./workspace-id";
import { wsFlag } from "./workspace-options";

export const trafficCommands: Command[] = [
  {
    path: "analytics dashboard",
    summary: "Daily traffic, sites and open threads for workspace admins.",
    ops: ["getWorkspaceDashboard"],
    args: [],
    flags: [
      wsFlag,
      {
        name: "group",
        type: "string",
        value: "<day|site|threads>",
        description: "Daily series (default), site ranking or unresolved discussions.",
      },
      {
        name: "source",
        type: "string",
        value: "<viewer|measured>",
        description: "Viewer opens or measured views. Defaults to the workspace setting.",
      },
      {
        name: "kind",
        type: "string",
        value: "<type>",
        description: "page, website, presentation or app.",
      },
      {
        name: "q",
        type: "string",
        value: "<name>",
        description: "Search by site name in site or threads.",
      },
      {
        name: "days",
        type: "number",
        value: "<7|30|90>",
        description: "UTC days including today. Default 30.",
      },
      {
        name: "limit",
        type: "number",
        value: "<rows>",
        description: "Page size from 1 to 100. Default 25.",
      },
      {
        name: "cursor",
        type: "string",
        value: "<value>",
        description: "Continue with nextCursor.",
      },
    ],
    examples: [
      "agenticpages analytics dashboard --days 30 --group site",
      "agenticpages analytics dashboard --source measured --limit 90 --days 90 --json",
    ],
    async run(ctx) {
      const query: Record<string, string> = {};
      for (const key of ["group", "source", "kind", "q", "days", "limit", "cursor"]) {
        const value = key === "days" || key === "limit" ? ctx.num(key) : ctx.str(key);
        if (value !== undefined) query[key] = String(value);
      }
      type Counts = { views: number; matched: number; clicks: number | null };
      const res = await ctx.api.request("GET", `/api/workspaces/${ws(ctx)}/dashboard/traffic`, {
        check: analyticsReplies.analyticsDashboard,
        query,
      });
      const describeCounts = (counts: Counts): string =>
        counts.clicks === null
          ? `${counts.views} opens · ${counts.matched} known`
          : `${counts.views} views · ${counts.matched} with a click · ${counts.clicks} clicks`;
      ctx.out.data(res, () =>
        [
          `${res.days} days · ${res.source}`,
          res.total && `Total  ${describeCounts(res.total)}`,
          res.previous && `Previous  ${describeCounts(res.previous)}`,
          ...res.items.map(
            (counts) =>
              `${counts.label}  ${describeCounts(
                counts,
              )}${counts.openThreads === null ? "" : ` · ${counts.openThreads} open threads`}`,
          ),
          res.items.length > 0 ? "" : "No sites.",
          res.nextCursor ? `Continue with --cursor ${res.nextCursor}` : "",
        ]
          .filter(Boolean)
          .join("\n"),
      );
    },
  },
];
