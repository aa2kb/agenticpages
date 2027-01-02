import { atPage } from "../at-page";
import { findPageId } from "../find-page-id";
import { discussionReplies } from "../replies/discussion";
import { teamReplies } from "../replies/team";
import { UsageError } from "../types";
import type { Command, Ctx } from "../types";
import { commentsInbox } from "./comments-inbox";
import { none } from "./empty-message";
import { threadsText } from "./threads-text";
import { enc, pageWorkspace, siteArg } from "./workspace-options";

/**
 * Sends a request about the comments of a page. The server resolves an id or an address, also for a page that another
 * workspace shared with you. With `--workspace` the page is looked up there, also by its name.
 */
async function atCommentPage<Answer>(
  ctx: Ctx,
  send: (path: string) => Promise<Answer>,
): Promise<Answer> {
  const ref = ctx.arg("site");
  const page = ctx.has("workspace") ? await findPageId(ctx, ref) : ref;
  return atPage(page, async (id) => send(`/api/sites/${id}/comments`));
}

/** Reads `--pin 0.5,120`: the share of the page width and the pixels from the top. */
function pinOf(ctx: Ctx): { x: number; y: number } | undefined {
  const pin = ctx.str("pin");
  if (pin === undefined) return undefined;
  const [, x, y] = /^(0(?:\.\d+)?|1(?:\.0+)?),(\d+)$/u.exec(pin) ?? [];
  if (x !== undefined && y !== undefined) return { x: Number(x), y: Number(y) };
  throw new UsageError(
    `--pin must be <x,y> (got "${pin}")`,
    "x is the share of the page width from 0 to 1, y is whole pixels from the top: --pin 0.5,120",
  );
}

export const commentsCommands: Command[] = [
  {
    path: "comments list",
    summary: "Show a page's comment threads.",
    ops: ["listComments"],
    args: [siteArg],
    flags: [
      pageWorkspace,
      {
        name: "status",
        type: "string",
        value: "<open|resolved|all>",
        description: "Which threads. Default all.",
      },
    ],
    examples: [
      "agenticpages comments list q3-review",
      "agenticpages comments list https://acme.agenticpages.dev/q3-review",
      "agenticpages comments list q3-review --status open --json",
      'agenticpages comments list "Q3 review" --workspace ws_a1b2c3d4e5f6g7h8',
    ],
    async run(ctx) {
      const res = await atCommentPage(ctx, async (path) =>
        ctx.api.request("GET", path, {
          check: discussionReplies.commentsList,
          query: { status: ctx.str("status") },
        }),
      );
      ctx.out.data(
        res,
        () => {
          if (!res.enabled) return none(ctx, "Comments are off in this workspace.");
          return res.threads.length > 0 ? threadsText(res.threads, ctx) : none(ctx, "No comments.");
        },
        () => res.threads.map((t) => t.id).join("\n"),
      );
    },
  },
  {
    path: "comments add",
    summary: "Comment on a page, or reply to a thread.",
    ops: ["addComment"],
    args: [
      siteArg,
      {
        name: "text",
        required: true,
        description: "The comment (up to 450 characters; replies 360).",
      },
    ],
    flags: [
      pageWorkspace,
      {
        name: "reply-to",
        type: "string",
        value: "<thread>",
        description: "Thread id (cm_...) to reply to.",
      },
      {
        name: "path",
        type: "string",
        value: "<path>",
        description: "The part of the page it is about, e.g. /pricing.",
      },
      {
        name: "pin",
        type: "string",
        value: "<x,y>",
        description: "The place on the page: share of its width (0 to 1) and pixels from the top.",
      },
      {
        name: "internal",
        type: "boolean",
        description: "Only people who can edit the page see it.",
      },
    ],
    examples: [
      'agenticpages comments add q3-review "Can we add Q2 numbers?"',
      'agenticpages comments add q3-review "Done" --reply-to cm_a1b2c3d4e5f6g7h8',
    ],
    async run(ctx) {
      const json = {
        body: ctx.arg("text"),
        parentId: ctx.str("reply-to"),
        path: ctx.str("path"),
        pin: pinOf(ctx),
        internal: ctx.bool("internal"),
      };
      const res = await atCommentPage(ctx, async (path) =>
        ctx.api.request("POST", path, { check: discussionReplies.threadDetail, json }),
      );
      ctx.out.data(
        res,
        () => `Posted.\n\n${threadsText([res.thread], ctx)}`,
        () => res.thread.id,
      );
    },
  },
  {
    path: "comments update",
    summary: "Resolve, reopen or edit a comment.",
    ops: ["updateComment"],
    args: [{ name: "comment", required: true, description: "Comment id (cm_...)." }],
    flags: [
      {
        name: "resolved",
        type: "boolean",
        negatable: true,
        description: "Resolve the thread (--no-resolved reopens it).",
      },
      {
        name: "text",
        type: "string",
        value: "<text>",
        description: "New text (your own comments).",
      },
    ],
    examples: [
      "agenticpages comments update cm_a1b2c3d4e5f6g7h8 --resolved",
      'agenticpages comments update cm_a1b2c3d4e5f6g7h8 --text "Fixed typo"',
    ],
    async run(ctx) {
      const json = { resolved: ctx.bool("resolved"), body: ctx.str("text") };
      if (json.resolved === undefined && json.body === undefined) {
        throw new UsageError("Nothing to change", "Pass --resolved, --no-resolved or --text.");
      }
      const res = await ctx.api.request("PATCH", `/api/comments/${enc(ctx.arg("comment"))}`, {
        check: discussionReplies.threadDetail,
        json,
      });
      ctx.out.data(res, () => threadsText([res.thread], ctx));
    },
  },
  {
    path: "comments delete",
    summary: "Delete a comment (a thread takes its replies with it).",
    ops: ["deleteComment"],
    args: [{ name: "comment", required: true, description: "Comment id (cm_...)." }],
    flags: [],
    examples: ["agenticpages comments delete cm_a1b2c3d4e5f6g7h8 --yes"],
    async run(ctx) {
      await ctx.confirm(`Delete comment ${ctx.arg("comment")}?`);
      const res = await ctx.api.request("DELETE", `/api/comments/${enc(ctx.arg("comment"))}`, {
        check: teamReplies.acknowledgement,
      });
      ctx.out.data(res, () => "Deleted.");
    },
  },
  commentsInbox,
];
