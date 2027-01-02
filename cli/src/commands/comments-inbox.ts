import { findPageId } from "../find-page-id";
import { discussionReplies } from "../replies/discussion";
import type { Command } from "../types";
import { none } from "./empty-message";
import { threadsText } from "./threads-text";
import { ws } from "./workspace-id";
import { wsFlag } from "./workspace-options";

/** `comments inbox`: the threads of a workspace, or of one page in it. */
export const commentsInbox: Command = {
  path: "comments inbox",
  summary: "Comments across your pages, grouped by page.",
  ops: ["listWorkspaceComments"],
  args: [],
  flags: [
    wsFlag,
    {
      name: "filter",
      type: "string",
      value: "<filter>",
      description: "open (default), internal, resolved or all.",
    },
    { name: "mine", type: "boolean", description: "Only pages you own." },
    {
      name: "site",
      type: "string",
      value: "<site>",
      description:
        "Only this page (id, address or name), also when it is archived or someone else owns it.",
    },
  ],
  examples: [
    "agenticpages comments inbox",
    "agenticpages comments inbox --filter all --mine",
    "agenticpages comments inbox --site q3-review",
  ],
  async run(ctx) {
    const ref = ctx.str("site");
    // The inbox covers every page that you can open, so the lookup does too.
    const site = ref === undefined ? undefined : await findPageId(ctx, ref);
    const res = await ctx.api.request("GET", `/api/workspaces/${ws(ctx)}/comments`, {
      check: discussionReplies.commentsInbox,
      query: { filter: ctx.str("filter"), mine: ctx.bool("mine") ? "true" : undefined, site },
    });
    ctx.out.data(res, () =>
      res.groups.length > 0
        ? res.groups
            .map(
              (group) =>
                `${ctx.out.style.bold(group.page.name)} ${ctx.out.style.dim(`${group.open} open of ${group.total}  ${group.page.viewerUrl}`)}\n${threadsText(group.threads, ctx).replaceAll(/^/gm, "  ")}`,
            )
            .join("\n\n")
        : none(ctx, "No comments here."),
    );
  },
};
