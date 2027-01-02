import { table, when } from "../output";
import { siteReplies } from "../replies/site";
import type { Command } from "../types";
import { listOrEmpty } from "./list-or-empty";
import { paging } from "./paging";
import { onlyWorkspace, pageFlags } from "./site-options";

export const viewersCommands: Command[] = [
  {
    path: "viewers list",
    summary: "List the people who opened your sites.",
    ops: ["listViewers"],
    args: [],
    flags: [...pageFlags, onlyWorkspace],
    examples: ["agenticpages viewers list", "agenticpages viewers list --page 1 --limit 20 --json"],
    async run(ctx) {
      const res = await ctx.api.request("GET", "/api/viewers", {
        check: siteReplies.viewersList,
        query: { ...paging(ctx), workspace: ctx.str("workspace") },
      });
      ctx.out.data(
        res,
        () =>
          listOrEmpty({
            rows: res.viewers,
            body: () =>
              table(
                ["EMAIL", "SITES", "LAST SITE", "LAST SEEN"],
                res.viewers.map((viewer) => [
                  viewer.email,
                  String(viewer.siteCount),
                  viewer.lastSite.host,
                  when(viewer.lastVerifiedAt),
                ]),
                ctx.out.style,
              ),
            empty: "No viewers yet.",
            ctx,
            page: res.page,
          }),
        () => res.viewers.map((v) => v.email).join("\n"),
      );
    },
  },
];
