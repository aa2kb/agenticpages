import { discussionReplies } from "../replies/discussion";
import type { Command } from "../types";
import { ws } from "./workspace-id";
import { enc, wsFlag, filterSite } from "./workspace-options";

export const visitorTimelineCommands: Command[] = [
  {
    path: "visitors timeline",
    summary: "Invitation, reading and discussion history for one external visitor (admins).",
    ops: ["getVisitorTimeline"],
    args: [{ name: "email", required: true, description: "Visitor email." }],
    flags: [
      wsFlag,
      filterSite,
      {
        name: "days",
        type: "number",
        value: "<7|30>",
        description: "UTC days including today. Default 30.",
      },
      {
        name: "limit",
        type: "number",
        value: "<rows>",
        description: "Page size from 1 to 100. Default 25.",
      },
      {
        name: "cursor",
        type: "string",
        value: "<value>",
        description: "Continue with nextCursor and the same filters.",
      },
    ],
    examples: [
      "agenticpages visitors timeline ana@client.com --days 7",
      "agenticpages visitors timeline ana@client.com --limit 10 --json",
    ],
    async run(ctx) {
      const query = {
        days: ctx.num("days"),
        site: ctx.str("site"),
        cursor: ctx.str("cursor"),
        limit: ctx.num("limit"),
      };
      const res = await ctx.api.request(
        "GET",
        `/api/workspaces/${ws(ctx)}/visitors/${enc(ctx.arg("email"))}/timeline`,
        { check: discussionReplies.visitorsTimeline, query },
      );
      const labels: Record<string, string> = {
        email_open: "Email image loaded",
        email_sent: "Email accepted",
        link_open: "Invitation link used",
        viewer_open: "Viewer opened",
        sign_in: "Signed in",
        invited: "Invited",
        view: "Measured view",
        click: "Click",
        comment: "Comment",
        reply: "Reply",
      };
      ctx.out.data(res, () =>
        [
          ...res.items.map((event) =>
            [
              new Date(event.at).toISOString(),
              labels[event.type] ?? event.type,
              event.siteName,
              event.version == null ? null : `v${event.version}`,
              event.path,
              event.target,
              event.commentId,
              event.device,
              event.browser,
              event.platform,
            ]
              .filter(Boolean)
              .join(" · "),
          ),
          res.items.length > 0 ? "" : "No activity in this period.",
          res.nextCursor ? `Continue with --cursor ${res.nextCursor}` : "",
        ]
          .filter(Boolean)
          .join("\n"),
      );
    },
  },
];
