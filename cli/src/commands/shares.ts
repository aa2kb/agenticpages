import { table, when } from "../output";
import { siteReplies } from "../replies/site";
import { UsageError } from "../types";
import type { Command } from "../types";
import { listOrEmpty } from "./list-or-empty";
import { sid } from "./site-id";
import { siteArg, siteWorkspace, enc } from "./site-options";

export const sharesCommands: Command[] = [
  {
    path: "shares list",
    summary: "List the people a page is shared with and their roles.",
    ops: ["listShares"],
    args: [siteArg],
    flags: [siteWorkspace],
    examples: ["agenticpages shares list my-portfolio"],
    async run(ctx) {
      const res = await ctx.api.request("GET", `/api/sites/${await sid(ctx)}/shares`, {
        check: siteReplies.sharesList,
      });
      ctx.out.data(
        res,
        () =>
          listOrEmpty({
            rows: res.shares,
            body: () =>
              table(
                ["ID", "EMAIL", "ROLE", "ADDED"],
                res.shares.map((s) => [s.id, s.email, s.role, when(s.createdAt)]),
                ctx.out.style,
              ),
            empty: "Not shared with anyone.",
            ctx,
          }),
        () => res.shares.map((s) => s.id).join("\n"),
      );
    },
  },
  {
    path: "shares send",
    summary: "Send or resend a one-use link to each visitor. Existing roles stay unchanged.",
    ops: ["sendShares"],
    args: [
      siteArg,
      {
        name: "emails",
        required: true,
        variadic: true,
        description: "Up to 50 emails, separated by spaces, commas or semicolons.",
      },
    ],
    flags: [
      siteWorkspace,
      {
        name: "role",
        type: "string",
        value: "<view|comment>",
        description: "Role for new visitors. Default comment.",
      },
    ],
    examples: ["agenticpages shares send my-portfolio friend@example.com colleague@example.com"],
    async run(ctx) {
      const role = ctx.str("role");
      if (role !== undefined && role !== "view" && role !== "comment") {
        throw new UsageError("--role must be view or comment");
      }
      const emails = ctx
        .rest("emails")
        .flatMap((part) => part.split(/[,;\s]+/))
        .filter(Boolean);
      if (emails.length === 0 || emails.length > 50) throw new UsageError("Enter 1 to 50 emails");
      const res = await ctx.api.request("POST", `/api/sites/${await sid(ctx)}/shares/send`, {
        check: siteReplies.sharesSend,
        json: { emails, role },
      });
      ctx.out.data(res, () =>
        res.results.map((r) => [r.email, r.status, r.reason].filter(Boolean).join("  ")).join("\n"),
      );
    },
  },
  {
    path: "shares add",
    summary: "Invite someone to a page. They get an email with the link.",
    ops: ["addShare"],
    args: [siteArg, { name: "email", required: true, description: "Email address to invite." }],
    flags: [
      siteWorkspace,
      {
        name: "role",
        type: "string",
        value: "<view|comment>",
        description: "What they may do. Default comment.",
      },
      {
        name: "notify",
        type: "boolean",
        negatable: true,
        description: "Email them the link. On by default; --no-notify skips it.",
      },
    ],
    examples: [
      "agenticpages shares add my-portfolio friend@example.com",
      "agenticpages shares add my-portfolio client@example.com --role view --no-notify",
    ],
    async run(ctx) {
      const role = ctx.str("role");
      if (role !== undefined && role !== "view" && role !== "comment") {
        throw new UsageError(`--role must be view or comment (got "${role}")`);
      }
      const res = await ctx.api.request("POST", `/api/sites/${await sid(ctx)}/shares`, {
        check: siteReplies.sharesAdd,
        json: { email: ctx.arg("email"), role, notify: ctx.bool("notify") },
      });
      ctx.out.data(
        res,
        () =>
          `Shared with ${res.share.email} as ${res.share.role} (${res.share.id}). Email: ${res.delivery}.`,
        () => res.share.id,
      );
    },
  },
  {
    path: "shares role",
    summary: "Change what an invited person may do on a page.",
    ops: ["updateShare"],
    args: [
      siteArg,
      { name: "share", required: true, description: "Share id (sh_...) from `shares list`." },
      { name: "role", required: true, description: "view or comment." },
    ],
    flags: [siteWorkspace],
    examples: ["agenticpages shares role my-portfolio sh_a1b2c3d4e5f6g7h8 view"],
    async run(ctx) {
      const role = ctx.arg("role");
      if (role !== "view" && role !== "comment") {
        throw new UsageError(`<role> must be view or comment (got "${role}")`);
      }
      const res = await ctx.api.request(
        "PATCH",
        `/api/sites/${await sid(ctx)}/shares/${enc(ctx.arg("share"))}`,
        { check: siteReplies.sharesRole, json: { role } },
      );
      ctx.out.data(res, () => `${res.share.email} can now ${res.share.role}.`);
    },
  },
  {
    path: "shares remove",
    summary: "Stop sharing a site with an email. Signs everyone out of the site.",
    ops: ["removeShare"],
    args: [
      siteArg,
      { name: "share", required: true, description: "Share id (sh_...) from `shares list`." },
    ],
    flags: [siteWorkspace],
    examples: [
      "agenticpages shares remove my-portfolio sh_a1b2c3d4e5f6g7h8",
      "agenticpages shares remove my-portfolio sh_a1b2c3d4e5f6g7h8 --yes",
    ],
    async run(ctx) {
      const id = await sid(ctx);
      await ctx.confirm(
        `Stop sharing ${ctx.arg("site")} with ${ctx.arg("share")}? Everyone is signed out of the site.`,
      );
      const res = await ctx.api.request(
        "DELETE",
        `/api/sites/${id}/shares/${enc(ctx.arg("share"))}`,
        { check: siteReplies.acknowledgement },
      );
      ctx.out.data(res, () => "Removed. The site's viewers were signed out.");
    },
  },
];
