import { details, table, when } from "../output";
import { analyticsReplies } from "../replies/analytics";
import { UsageError } from "../types";
import type { Command, Ctx } from "../types";
import { none } from "./empty-message";
import { sid } from "./site-id";
import { siteWorkspace } from "./site-options";
import { enc, siteArg } from "./workspace-options";

const maxReaderLimit = 25;
function validateReaderPaging(
  section: string | undefined,
  cursor: string | undefined,
  limit: number | undefined,
): void {
  if (section !== "readers" && (cursor !== undefined || limit !== undefined)) {
    throw new UsageError("Paging requires --section readers");
  }
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > maxReaderLimit)) {
    throw new UsageError("--limit must be between 1 and 25");
  }
}
function statsQuery(ctx: Ctx): {
  days: number | undefined;
  section: string | undefined;
  cursor: string | undefined;
  limit: number | undefined;
} {
  const days = ctx.num("days");
  const section = ctx.str("section");
  const cursor = ctx.str("cursor");
  const limit = ctx.num("limit");
  if (days !== undefined && ![7, 30, 90].includes(days)) {
    throw new UsageError("--days must be 7, 30 or 90");
  }
  if (section !== undefined && section !== "traffic" && section !== "readers") {
    throw new UsageError("--section must be traffic or readers");
  }
  validateReaderPaging(section, cursor, limit);
  return { days, section, cursor, limit };
}
export const siteStatisticsCommands: Command[] = [
  {
    path: "sites stats",
    summary: "A page's views, readers and comments (people who can edit it).",
    ops: ["getPageStats"],
    args: [siteArg],
    flags: [
      siteWorkspace,
      {
        name: "days",
        type: "number",
        value: "<7|30|90>",
        description: "Traffic period in days. Default 30.",
      },
      {
        name: "section",
        type: "string",
        value: "<traffic|readers>",
        description: "Show just traffic or recent readers. Default both.",
      },
      {
        name: "cursor",
        type: "string",
        value: "<cursor>",
        description: "Next page token from --section readers --json.",
      },
      {
        name: "limit",
        type: "number",
        value: "<n>",
        description: "Readers per page, 1 to 25. Default 25.",
      },
    ],
    examples: [
      "agenticpages sites stats q3-review",
      "agenticpages sites stats q3-review --section traffic --days 7 --json",
      "agenticpages sites stats q3-review --section readers --limit 10 --json",
    ],
    async run(ctx) {
      const query = statsQuery(ctx);
      const id = await sid(ctx);
      const res = await ctx.api.request("GET", `/api/sites/${enc(id)}/stats`, {
        check: analyticsReplies.sitesStats,
        query,
      });
      ctx.out.data(res, () => {
        const lines = [];
        const t = res.totals;
        if (t) {
          lines.push(
            details(
              [
                ["views", t.views],
                ["readers", t.visitors],
                ["comments", t.comments],
                ["open threads", t.openComments],
              ],
              ctx.out.style,
            ),
          );
        }
        if (res.readers && res.readers.length > 0) {
          lines.push(
            table(
              ["READER", "TEAM", "VIEWS", "LAST OPENED"],
              res.readers.map((reader) => [
                reader.name ?? reader.email,
                reader.team ? "yes" : "",
                String(reader.views),
                when(reader.lastAt),
              ]),
              ctx.out.style,
            ),
          );
        } else if (!t) lines.push(none(ctx, "No readers on this page."));
        return lines.join("\n\n");
      });
    },
  },
];
