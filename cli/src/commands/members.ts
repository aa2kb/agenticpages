import { table, when } from "../output";
import type { Result } from "../replies/check";
import { teamReplies } from "../replies/team";
import { UsageError } from "../types";
import type { Command, Ctx } from "../types";
import { none } from "./empty-message";
import { ws } from "./workspace-id";
import { enc, wsFlag } from "./workspace-options";

type Member = Result<typeof teamReplies.membersRole>["member"];
const membersTable = (rows: Member[], ctx: Ctx): string =>
  rows.length > 0
    ? table(
        ["ID", "EMAIL", "NAME", "ROLE", "STATUS", "SINCE"],
        rows.map((member) => [
          member.id,
          member.email,
          member.name ?? "-",
          member.role,
          member.status,
          when(member.joinedAt ?? member.createdAt),
        ]),
        ctx.out.style,
      )
    : none(ctx, "No members.");

export const membersCommands: Command[] = [
  {
    path: "members list",
    summary: "List a workspace's members and invitations (owners and admins).",
    ops: ["listMembers"],
    args: [],
    flags: [
      wsFlag,
      { name: "page", type: "number", value: "<n>", description: "Page number. Default 1." },
      {
        name: "limit",
        type: "number",
        value: "<n>",
        description: "Rows per page, 1 to 100. Default 20.",
      },
    ],
    examples: [
      "agenticpages members list",
      "agenticpages members list --workspace ws_a1b2c3d4e5f6g7h8 --json",
    ],
    async run(ctx) {
      const res = await ctx.api.request("GET", `/api/workspaces/${ws(ctx)}/members`, {
        check: teamReplies.membersList,
        query: { page: ctx.num("page"), limit: ctx.num("limit") },
      });
      ctx.out.data(
        res,
        () => membersTable(res.members, ctx),
        () => res.members.map((m) => m.email).join("\n"),
      );
    },
  },
  {
    path: "members invite",
    summary: "Invite people to the workspace by email (owners and admins).",
    ops: ["inviteMembers"],
    args: [
      {
        name: "emails",
        required: true,
        variadic: true,
        description: "One or more email addresses.",
      },
    ],
    flags: [
      wsFlag,
      {
        name: "role",
        type: "string",
        value: "<member|admin>",
        description: "Their role. Default member.",
      },
    ],
    examples: [
      "agenticpages members invite ana@acme.com ben@acme.com",
      "agenticpages members invite cto@acme.com --role admin",
    ],
    async run(ctx) {
      const role = ctx.str("role") ?? "member";
      if (role !== "member" && role !== "admin") {
        throw new UsageError(`--role must be member or admin (got "${role}")`);
      }
      const res = await ctx.api.request("POST", `/api/workspaces/${ws(ctx)}/members`, {
        check: teamReplies.membersInvite,
        json: { emails: ctx.rest("emails"), role },
      });
      ctx.out.data(res, () =>
        [
          res.members.length > 0 ? `Invited:\n${membersTable(res.members, ctx)}` : "",
          ...res.skipped.map((s) => ctx.out.style.yellow(`Skipped ${s.email}: ${s.reason}`)),
        ]
          .filter(Boolean)
          .join("\n"),
      );
    },
  },
  {
    path: "members role",
    summary: "Change a member's role (owners and admins).",
    ops: ["updateMember"],
    args: [
      { name: "member", required: true, description: "Member id (wm_...) from `members list`." },
      { name: "role", required: true, description: "member or admin." },
    ],
    flags: [wsFlag],
    examples: ["agenticpages members role wm_a1b2c3d4e5f6g7h8 admin"],
    async run(ctx) {
      const role = ctx.arg("role");
      if (role !== "member" && role !== "admin") {
        throw new UsageError(`<role> must be member or admin (got "${role}")`);
      }
      const res = await ctx.api.request(
        "PATCH",
        `/api/workspaces/${ws(ctx)}/members/${enc(ctx.arg("member"))}`,
        { check: teamReplies.membersRole, json: { role } },
      );
      ctx.out.data(res, () => `${res.member.email} is now ${res.member.role}.`);
    },
  },
  {
    path: "members remove",
    summary: "Remove a member or cancel an invitation. Their pages stay.",
    ops: ["removeMember"],
    args: [
      { name: "member", required: true, description: "Member id (wm_...) from `members list`." },
    ],
    flags: [wsFlag],
    examples: ["agenticpages members remove wm_a1b2c3d4e5f6g7h8 --yes"],
    async run(ctx) {
      await ctx.confirm(`Remove ${ctx.arg("member")} from the workspace?`);
      const res = await ctx.api.request(
        "DELETE",
        `/api/workspaces/${ws(ctx)}/members/${enc(ctx.arg("member"))}`,
        { check: teamReplies.acknowledgement },
      );
      ctx.out.data(res, () => "Removed.");
    },
  },
];
