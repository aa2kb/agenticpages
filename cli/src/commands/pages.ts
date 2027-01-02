import { atPage } from "../at-page";
import { findPage } from "../find-page";
import { details, table, when } from "../output";
import type { Result } from "../replies/check";
import { directoryReplies } from "../replies/directory";
import type { Command } from "../types";
import { none } from "./empty-message";
import { who } from "./person-name";
import { ws } from "./workspace-id";
import { pageWorkspace, wsFlag } from "./workspace-options";

function directoryRows(res: Result<typeof directoryReplies.pagesList>): string[][] {
  return [
    ...res.folders.map((folder) => [
      folder.starred ? "★" : "",
      folder.id,
      `${folder.name}/`,
      folder.kind,
      who(folder.owner),
      `${folder.pageCount} pages`,
      "-",
      when(folder.updatedAt),
    ]),
    ...res.pages.map((page) => [
      page.starred ? "★" : "",
      page.id,
      page.name,
      page.kind,
      who(page.owner),
      page.accessLevel,
      `${page.commentCount}`,
      when(page.updatedAt),
    ]),
  ];
}
export const pagesCommands: Command[] = [
  {
    path: "pages list",
    summary: "Browse pages and folders: all, starred, archive or shared.",
    ops: ["listPages"],
    args: [],
    flags: [
      wsFlag,
      {
        name: "activity",
        type: "boolean",
        description: "Include permitted 30-day activity in JSON.",
      },
      {
        name: "view",
        type: "string",
        value: "<view>",
        description:
          "all (default), sites (across drives), starred, archive, shared, shared-with-me or shared-by-me.",
      },
      {
        name: "folder",
        type: "string",
        value: "<id>",
        description: "Open a folder or drive (fd_...).",
      },
      { name: "mine", type: "boolean", description: "Only items you own." },
      {
        name: "type",
        type: "string",
        value: "<type>",
        description: "folder, drive, page, presentation, website or app.",
      },
      {
        name: "search",
        type: "string",
        value: "<text>",
        description:
          "Search the chosen view or folder; without one, every page and folder you can open.",
      },
      {
        name: "sort",
        type: "string",
        value: "<recent|name>",
        description: "Order. Default recent.",
      },
    ],
    examples: [
      "agenticpages pages list",
      "agenticpages pages list --view starred",
      "agenticpages pages list --folder fd_a1b2c3d4e5f6g7h8 --type presentation",
    ],
    async run(ctx) {
      const res = await ctx.api.request("GET", `/api/workspaces/${ws(ctx)}/pages`, {
        check: directoryReplies.pagesList,
        query: {
          activity: ctx.bool("activity") ? "30" : undefined,
          view: ctx.str("view"),
          folder: ctx.str("folder"),
          mine: ctx.bool("mine") ? "true" : undefined,
          type: ctx.str("type"),
          q: ctx.str("search"),
          sort: ctx.str("sort"),
        },
      });
      ctx.out.data(
        res,
        () => {
          const rows = directoryRows(res);
          const crumbs =
            res.breadcrumb.length > 0
              ? `${ctx.out.style.dim(res.breadcrumb.map((b) => b.name).join(" / "))}\n`
              : "";
          return (
            crumbs +
            (rows.length > 0
              ? table(
                  ["", "ID", "NAME", "TYPE", "OWNER", "ACCESS", "COMMENTS", "UPDATED"],
                  rows,
                  ctx.out.style,
                )
              : none(ctx, "Nothing here yet."))
          );
        },
        () => [...res.folders.map((f) => f.id), ...res.pages.map((p) => p.id)].join("\n"),
      );
    },
  },
  {
    path: "pages open",
    summary: "Check your access to a page and get its viewer link.",
    ops: ["viewPage"],
    args: [
      { name: "page", required: true, description: "The page's address or link, e.g. q3-review." },
    ],
    flags: [
      pageWorkspace,
      {
        name: "path",
        type: "string",
        value: "<path>",
        description: "A path inside the page, e.g. /pricing.",
      },
    ],
    examples: [
      "agenticpages pages open q3-review",
      "agenticpages pages open q3-review --json",
      'agenticpages pages open "Q3 review" --workspace ws_a1b2c3d4e5f6g7h8',
    ],
    async run(ctx) {
      const ref = ctx.arg("page");
      const { subdomain: label } = ctx.has("workspace")
        ? await findPage(ctx, ref)
        : { subdomain: ref };
      const res = await atPage(label, async (page) =>
        ctx.api.request("GET", `/api/view/${page}`, {
          check: directoryReplies.pagesOpen,
          query: { track: "false", path: ctx.str("path") },
        }),
      );
      ctx.out.data(
        res,
        () =>
          res.page
            ? details(
                [
                  ["page", res.page.name],
                  ["open", res.page.viewerUrl],
                  ["live version", res.page.version],
                  ["your role", res.role],
                  ["open comments", res.comments.enabled ? res.comments.count : "off"],
                ],
                ctx.out.style,
              )
            : `No access (${res.access}).`,
        () => res.page?.viewerUrl ?? "",
      );
    },
  },
];
