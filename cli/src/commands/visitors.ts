import { details, table, when } from "../output";
import type { Result } from "../replies/check";
import { discussionReplies } from "../replies/discussion";
import type { Command } from "../types";
import { none } from "./empty-message";
import { ws } from "./workspace-id";
import { enc, wsFlag } from "./workspace-options";

type Visitor = Result<typeof discussionReplies.visitorsGet>["visitor"];

function visitorSource(visitor: Visitor): string {
  const { type, by } = visitor.source;
  if (type === "invited") return by ? `Invited by ${by}` : "Invited";
  return type === "comment" ? "Public comment" : "Email link";
}
export const visitorsCommands: Command[] = [
  {
    path: "visitors list",
    summary: "People outside the team who were invited to, opened or commented on pages (admins).",
    ops: ["listVisitors"],
    args: [],
    flags: [
      wsFlag,
      {
        name: "status",
        type: "string",
        value: "<invited|active|all>",
        description: "Filter by status. Default all.",
      },
      { name: "search", type: "string", value: "<text>", description: "Match an email or name." },
    ],
    examples: ["agenticpages visitors list", "agenticpages visitors list --status invited --json"],
    async run(ctx) {
      const res = await ctx.api.request("GET", `/api/workspaces/${ws(ctx)}/visitors`, {
        check: discussionReplies.visitorsList,
        query: { status: ctx.str("status"), q: ctx.str("search") },
      });

      ctx.out.data(
        res,
        () =>
          [
            ctx.out.style.dim(
              `${res.stats.active} active, ${res.stats.invited} invited, ${res.stats.views} views`,
            ),
            res.visitors.length > 0
              ? table(
                  [
                    "EMAIL",
                    "NAME",
                    "STATUS",
                    "SOURCE",
                    "LAST PAGE",
                    "VIEWS",
                    "COMMENTS",
                    "LAST SEEN",
                  ],
                  res.visitors.map((visitor) => [
                    visitor.email,
                    visitor.name ?? "-",
                    visitor.status,
                    visitorSource(visitor),
                    visitor.lastPage?.name ?? "-",
                    String(visitor.views),
                    String(visitor.comments),
                    when(visitor.lastSeenAt),
                  ]),
                  ctx.out.style,
                )
              : none(ctx, "No visitors yet."),
          ].join("\n"),
        () => res.visitors.map((v) => v.email).join("\n"),
      );
    },
  },
  {
    path: "visitors get",
    summary: "One visitor's pages and comments (admins).",
    ops: ["getVisitor"],
    args: [{ name: "email", required: true, description: "The visitor's email." }],
    flags: [wsFlag],
    examples: ["agenticpages visitors get ana@client.com"],
    async run(ctx) {
      const res = await ctx.api.request(
        "GET",
        `/api/workspaces/${ws(ctx)}/visitors/${enc(ctx.arg("email"))}`,
        { check: discussionReplies.visitorsGet },
      );
      ctx.out.data(res, () =>
        [
          details(
            [
              ["email", res.visitor.email],
              ["name", res.visitor.name ?? "-"],
              ["status", res.visitor.status],
              ["views", res.visitor.views],
              ["comments", res.visitor.comments],
              ["last seen", when(res.visitor.lastSeenAt)],
            ],
            ctx.out.style,
          ),
          res.pages.length > 0
            ? `\n${table(
                ["PAGE", "INVITED", "VIEWS", "COMMENTS", "LAST OPENED"],
                res.pages.map((page) => [
                  page.page.name,
                  page.invited ? "yes" : "",
                  String(page.views),
                  String(page.comments),
                  when(page.lastAt),
                ]),
                ctx.out.style,
              )}`
            : "",
          res.recentComments.length > 0
            ? `\n${res.recentComments.map((m) => `  ${m.page.name}: ${m.body} ${ctx.out.style.dim(when(m.createdAt))}`).join("\n")}`
            : "",
        ]
          .filter(Boolean)
          .join("\n"),
      );
    },
  },
];
