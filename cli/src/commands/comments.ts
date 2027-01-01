import { when } from "../output";
import type { Result } from "../replies/check";
import { discussionReplies } from "../replies/discussion";
import { teamReplies } from "../replies/team";
import { UsageError } from "../types";
import type { Command, Ctx } from "../types";
import { none } from "./empty-message";
import { who } from "./person-name";
import { ws } from "./workspace-id";
import { enc, wsFlag, siteArg } from "./workspace-options";
/** Comments accept a page id or its address, also for pages shared with you (the server resolves it). */
const pageRef = (ctx: Ctx): string =>
  enc(
    ctx
      .arg("site")
      .toLowerCase()
      .replace(/^https?:\/\//, "")
      .replace(/[./].*$/, ""),
  );
type Thread = Result<typeof discussionReplies.threadDetail>["thread"];
const threadsText = (threads: Thread[], ctx: Ctx): string =>
  threads
    .map((t) =>
      [
        `${ctx.out.style.bold(who(t.author))}${t.internal ? " [internal]" : ""}${t.resolved ? " [resolved]" : ""} ${ctx.out.style.dim(`${when(t.createdAt)}  ${t.id}${t.path ? `  ${t.path}` : ""}`)}`,
        `  ${t.body}`,
        ...t.replies.map(
          (r) => `    ↳ ${who(r.author)}: ${r.body} ${ctx.out.style.dim(when(r.createdAt))}`,
        ),
      ].join("\n"),
    )
    .join("\n\n");

export const commentsCommands: Command[] = [
  {
    path: "comments list",
    summary: "Show a page's comment threads.",
    ops: ["listComments"],
    args: [siteArg],
    flags: [
      {
        name: "status",
        type: "string",
        value: "<open|resolved|all>",
        description: "Which threads. Default all.",
      },
    ],
    examples: [
      "agenticpages comments list q3-review",
      "agenticpages comments list q3-review --status open --json",
    ],
    async run(ctx) {
      const res = await ctx.api.request("GET", `/api/sites/${pageRef(ctx)}/comments`, {
        check: discussionReplies.commentsList,
        query: { status: ctx.str("status") },
      });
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
      const res = await ctx.api.request("POST", `/api/sites/${pageRef(ctx)}/comments`, {
        check: discussionReplies.threadDetail,
        json: {
          body: ctx.arg("text"),
          parentId: ctx.str("reply-to"),
          path: ctx.str("path"),
          internal: ctx.bool("internal"),
        },
      });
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
  {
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
    ],
    examples: ["agenticpages comments inbox", "agenticpages comments inbox --filter all --mine"],
    async run(ctx) {
      const res = await ctx.api.request("GET", `/api/workspaces/${ws(ctx)}/comments`, {
        check: discussionReplies.commentsInbox,
        query: { filter: ctx.str("filter"), mine: ctx.bool("mine") ? "true" : undefined },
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
  },
];
