import { details, table } from "../output";
import { analyticsReplies } from "../replies/analytics";
import type { Result } from "../replies/check";
import { UsageError } from "../types";
import type { Command, Style } from "../types";
import { ws } from "./workspace-id";
import { wsFlag } from "./workspace-options";

type Report = Result<typeof analyticsReplies.analyticsWorkspace>;
function folderTable(rows: NonNullable<Report["commentsByFolder"]>, style: Style): string {
  if (rows.length === 0) return "";
  const cells = rows.map((row) => [
    row.folder?.name ?? "No folder",
    ...[row.threads, row.replies, row.open, row.resolved].map(String),
  ]);
  const head = ["FOLDER", "THREADS", "REPLIES", "OPEN", "RESOLVED"];
  return `\n${style.bold("Comments by folder")}\n${table(head, cells, style)}`;
}
export const workspaceAnalyticsCommands: Command[] = [
  {
    path: "analytics workspace",
    summary: "Workspace views, readers, top pages, the team and comments (admins).",
    ops: ["getWorkspaceAnalytics"],
    args: [],
    flags: [
      wsFlag,
      {
        name: "days",
        type: "number",
        value: "<7|30|90>",
        description: "Period in days. Default 30.",
      },
      {
        name: "folder",
        type: "string",
        value: "<id>",
        description: "Only pages in this folder or drive and its subfolders.",
      },
    ],
    examples: [
      "agenticpages analytics workspace",
      "agenticpages analytics workspace --days 7 --json",
    ],
    async run(ctx) {
      const days = ctx.num("days");
      if (days !== undefined && ![7, 30, 90].includes(days)) {
        throw new UsageError("--days must be 7, 30 or 90");
      }
      const res = await ctx.api.request("GET", `/api/workspaces/${ws(ctx)}/analytics`, {
        check: analyticsReplies.analyticsWorkspace,
        query: { days: days === undefined ? undefined : String(days), folder: ctx.str("folder") },
      });
      ctx.out.data(res, () =>
        [
          res.analyticsEnabled === false
            ? ctx.out.style.dim("Analytics is off for this workspace. New visits are not counted.")
            : "",
          details(Object.entries(res.totals), ctx.out.style),
          ctx.out.style.dim(
            `Readers: ${res.readerMix.team} team, ${res.readerMix.guests} guests, ${res.readerMix.anonymous} anonymous (last ${res.days} days)`,
          ),
          res.topPages.length > 0
            ? `\n${ctx.out.style.bold("Top pages")}\n${table(
                ["PAGE", "VIEWS", "READERS", "COMMENTS"],
                res.topPages.map((page) => [
                  page.page.name,
                  String(page.views),
                  String(page.visitors),
                  String(page.comments),
                ]),
                ctx.out.style,
              )}`
            : "",
          res.people.length > 0
            ? `\n${ctx.out.style.bold("Team")}\n${table(
                ["MEMBER", "PAGES", "VIEWS", "COMMENTS"],
                res.people.map((person) => [
                  person.name ?? person.email,
                  String(person.pages),
                  String(person.views),
                  String(person.comments),
                ]),
                ctx.out.style,
              )}`
            : "",
          folderTable(res.commentsByFolder ?? [], ctx.out.style),
        ]
          .filter(Boolean)
          .join("\n"),
      );
    },
  },
];
