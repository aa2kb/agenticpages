import { details } from "../output";
import { analyticsReplies } from "../replies/analytics";
import type { Command } from "../types";
import { ws } from "./workspace-id";
import { wsFlag } from "./workspace-options";

function reportFilter(name: string): string {
  if (name === "cursor") return "Continue from nextCursor.";
  if (name === "visitor") return "Verified email.";
  return `Filter by ${name} id.`;
}
export const reportsCommands: Command[] = [
  {
    path: "analytics report",
    summary: "Measured views, clicks and email sign-ins for workspace admins.",
    ops: ["getVisitorReport"],
    args: [],
    flags: [
      wsFlag,
      {
        name: "group",
        type: "string",
        value: "<dimension>",
        description:
          "total, day, hour, site, auth, page, version, target, browser, device, platform, country, region, city, language, viewport, source, visitor, session, browserId or timeline.",
      },
      {
        name: "days",
        type: "number",
        value: "<7|30|90>",
        description: "UTC days. Default 30. Detail limited to 30.",
      },
      {
        name: "limit",
        type: "number",
        value: "<rows>",
        description: "Page size, 1 to 100. Default 25.",
      },
      ...["site", "folder", "visitor", "session", "cursor"].map((name) => ({
        name,
        type: "string" as const,
        value: "<value>",
        description: reportFilter(name),
      })),
    ],
    examples: [
      "agenticpages analytics report --group site --days 30",
      "agenticpages analytics report --group timeline --limit 10 --json",
    ],
    async run(ctx) {
      const query: Record<string, string> = {};
      for (const key of [
        "group",
        "site",
        "folder",
        "visitor",
        "session",
        "cursor",
        "limit",
        "days",
      ]) {
        const value = key === "days" || key === "limit" ? ctx.num(key) : ctx.str(key);
        if (value !== undefined) query[key] = String(value);
      }
      const res = await ctx.api.request("GET", `/api/workspaces/${ws(ctx)}/reports`, {
        check: analyticsReplies.analyticsReport,
        query,
      });
      ctx.out.data(res, () =>
        [
          `${res.days} days · ${res.enabled ? "Measuring" : "Paused"}`,
          ...res.items.map((item) =>
            details(
              Object.entries(item).map<[string, string | number]>(([field, value]) => [
                field,
                value ?? "-",
              ]),
              ctx.out.style,
            ),
          ),
          res.items.length > 0 ? "" : "No observations.",
          res.nextCursor ? `Continue with --cursor ${res.nextCursor}` : "",
        ]
          .filter(Boolean)
          .join("\n\n"),
      );
    },
  },
];
