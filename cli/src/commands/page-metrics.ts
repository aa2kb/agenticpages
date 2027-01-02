import { metricValue } from "../metric-value";
import { table, when } from "../output";
import { directoryReplies } from "../replies/directory";
import type { Command } from "../types";
import { none } from "./empty-message";
import { listFlags } from "./list-flags";
import { paging } from "./paging";
import { ws } from "./workspace-id";
import { enc, wsFlag } from "./workspace-options";

export const pageMetricsCommands: Command[] = [
  {
    path: "pages rows",
    summary: "List lightweight page rows without metrics.",
    ops: ["listPageRows"],
    args: [],
    flags: [
      wsFlag,
      {
        name: "view",
        type: "string",
        value: "<view>",
        description:
          "all (default drive), sites (all drives), starred, archive, shared, shared-with-me or shared-by-me.",
      },
      {
        name: "folder",
        type: "string",
        value: "<id>",
        description: "Only pages directly in this folder or drive.",
      },
      ...listFlags,
    ],
    examples: [
      "agenticpages pages rows --view sites",
      "agenticpages pages rows --view starred --limit 10",
      "agenticpages pages rows --view shared-with-me --search report --sort name",
    ],
    async run(ctx) {
      const res = await ctx.api.request("GET", `/api/workspaces/${ws(ctx)}/pages/rows`, {
        check: directoryReplies.pagesRows,
        query: {
          view: ctx.str("view"),
          folder: ctx.str("folder"),
          q: ctx.str("search"),
          sort: ctx.str("sort"),
          ...paging(ctx),
        },
      });
      ctx.out.data(
        res,
        () =>
          res.pages.length > 0
            ? `${table(
                ["ID", "NAME", "ROLE", "UPDATED"],
                res.pages.map((p) => [p.id, p.name, p.role, when(p.updatedAt)]),
                ctx.out.style,
              )}\nPage ${res.page.page} of ${res.page.pages}`
            : none(ctx, "No pages."),
        () => res.pages.map((p) => p.id).join("\n"),
      );
    },
  },
  {
    path: "pages metrics",
    summary: "Read one metric for up to 100 page IDs.",
    ops: ["getPageMetric"],
    args: [
      {
        name: "metric",
        required: true,
        description:
          "visits, comments, clicks, clicked-views, daily, open-comments, guests or owners.",
      },
      { name: "ids", required: true, description: "Comma-separated page IDs from pages rows." },
    ],
    flags: [wsFlag],
    examples: ["agenticpages pages metrics daily st_a1b2c3d4e5f6g7h8"],
    async run(ctx) {
      const res = await ctx.api.request(
        "GET",
        `/api/workspaces/${ws(ctx)}/pages/metrics/${enc(ctx.arg("metric"))}`,
        { check: directoryReplies.pagesMetrics, query: { ids: ctx.arg("ids") } },
      );
      ctx.out.data(res, () => {
        const first = res.items[0];
        if (!first) return none(ctx, "No accessible pages for this metric.");
        const fields = Object.keys(first).filter((key) => key !== "id");
        return table(
          ["ID", ...fields],
          res.items.map((row) => [row.id, ...fields.map((key) => metricValue(key, row[key]))]),
          ctx.out.style,
        );
      });
    },
  },
];
