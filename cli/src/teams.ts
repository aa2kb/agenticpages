/**
 * Commands for team workspaces: workspaces, members, the pages directory, folders and drives, stars,
 * comments, visitors and workspace analytics. Part of the command table in commands.ts.
 * See docs/features/team-workspaces.md.
 */
import { readFile, stat } from "node:fs/promises";
import { extname, resolve } from "node:path";

import { resolveSite } from "./client";
import { details, table, when } from "./output";
import { UsageError } from "./types";
import type { ArgSpec, Command, Ctx, FlagSpec } from "./types";

const enc = encodeURIComponent;
const wsFlag: FlagSpec = {
  name: "workspace",
  type: "string",
  value: "<id>",
  description: "Workspace id. Default: your current workspace.",
};
const ws = (ctx: Ctx) => enc(ctx.str("workspace") ?? "current");
const wsArg: ArgSpec = { name: "workspace", required: true, description: "Workspace id (ws_...)." };
const siteArg: ArgSpec = {
  name: "site",
  required: true,
  description: "Page id (st_...) or its address, e.g. q3-review.",
};
const folderArg: ArgSpec = {
  name: "folder",
  required: true,
  description: "Folder or drive id (fd_...).",
};
/** Comments accept a page id or its address, also for pages shared with you (the server resolves it). */
const pageRef = (ctx: Ctx) =>
  enc(
    ctx
      .arg("site")
      .toLowerCase()
      .replace(/^https?:\/\//, "")
      .replace(/[./].*$/, ""),
  );
const yesNo = (b: boolean) => (b ? "on" : "off");
const none = (ctx: Ctx, text: string) => ctx.out.style.dim(text);

const deviceDays: FlagSpec = {
  name: "days",
  type: "number",
  value: "<7|30|90>",
  description: "UTC days including today. Default 30. Visitor detail covers up to 30 days.",
};
const filterSite: FlagSpec = {
  name: "site",
  type: "string",
  value: "<id>",
  description: "Only activity on this site id.",
};
async function showDevices(ctx: Ctx, url: string, siteOnly = false) {
  const query = siteOnly
    ? { days: ctx.num("days") }
    : {
        days: ctx.num("days"),
        site: ctx.str("site"),
        visitor: ctx.str("visitor"),
        source: ctx.str("source"),
        kind: ctx.str("kind"),
      };
  const res = await ctx.api.request<{
    source: string;
    days: number;
    enabled: boolean;
    items: { device: string; views: number; clicks: number | null; sessions: number | null }[];
  }>("GET", url, { query });
  ctx.out.data(res, () =>
    [
      `${res.days} days · ${res.source}${res.enabled ? "" : " · paused"}`,
      table(
        ["DEVICE", res.source === "viewer" ? "OPENS" : "VIEWS", "CLICKS", "SESSIONS"],
        res.items.map((r) => [
          r.device,
          String(r.views),
          String(r.clicks ?? "-"),
          String(r.sessions ?? "-"),
        ]),
        ctx.out.style,
      ),
    ].join("\n"),
  );
}

type Workspace = {
  workspaceSubdomain?: string | null;
  subdomainChangeAllowedAt?: string | null;
  id: string;
  name: string;
  personal: boolean;
  role: string;
  current: boolean;
  memberCount?: number;
  domain: string | null;
  domainVerified: boolean;
  domainRecord: { type: string; name: string; value: string } | null;
  settings: {
    detailedAnalytics: boolean;
    allowJoin: boolean;
    domainSharing: boolean;
    clientAccess: boolean;
    analyticsEnabled: boolean;
    commentsEnabled: boolean;
    commentVisibility: string;
    headerLogo: string | null;
    headerBackground: string | null;
    headerText: string | null;
    headerAccent: string | null;
    headerShowName: boolean;
    headerLabel: string | null;
    headerNotice: string | null;
  };
  createdAt: string;
};
type Member = {
  id: string;
  email: string;
  name: string | null;
  role: string;
  status: string;
  joinedAt: string | null;
  createdAt: string;
};
type Person = { email: string; name: string | null };
type PageItem = {
  id: string;
  name: string;
  subdomain: string;
  url: string;
  viewerUrl: string;
  kind: string;
  folderName: string | null;
  owner: Person;
  accessLevel: string;
  guestCount: number;
  commentCount: number;
  openComments: number;
  starred: boolean;
  role: string;
  updatedAt: string;
};
type FolderItem = {
  id: string;
  name: string;
  kind: string;
  owner: Person;
  role: string;
  memberCount: number;
  pageCount: number;
  starred: boolean;
  updatedAt: string;
};
type Thread = {
  id: string;
  author: Person & { team: boolean; you: boolean };
  body: string;
  path: string | null;
  internal: boolean;
  resolved: boolean;
  createdAt: string;
  replies: { id: string; author: Person; body: string; createdAt: string }[];
};
type Visitor = {
  email: string;
  name: string | null;
  status: string;
  source: { type: string; by: string | null };
  lastPage: { name: string } | null;
  pages: number;
  views: number;
  comments: number;
  lastSeenAt: string | null;
};

const who = (p: Person) => p.name ?? p.email;

const wsBlock = (w: Workspace, ctx: Ctx) => {
  const lines = [
    details(
      [
        ["id", w.id],
        ["name", w.name + (w.personal ? " (personal)" : "")],
        ["your role", w.role],
        ["current", w.current ? "yes" : "no"],
        ["workspace subdomain", w.workspaceSubdomain ?? "-"],
        ["next rename", w.subdomainChangeAllowedAt ?? "now"],
        ["members", w.memberCount ?? "-"],
        [
          "domain",
          w.domain ? `${w.domain} (${w.domainVerified ? "verified" : "not verified"})` : "-",
        ],
        ["join with work email", yesNo(w.settings.allowJoin)],
        ["share with the domain", yesNo(w.settings.domainSharing)],
        ["client access", yesNo(w.settings.clientAccess)],
        ["analytics", yesNo(w.settings.analyticsEnabled)],
        ["detailed analytics", yesNo(w.settings.detailedAnalytics)],
        ["comments", w.settings.commentsEnabled ? `on (${w.settings.commentVisibility})` : "off"],
        [
          "header",
          [
            w.settings.headerShowName ? "page name" : "",
            w.settings.headerLabel ?? "",
            w.settings.headerNotice ?? "",
          ]
            .filter(Boolean)
            .join(" | ") || "-",
        ],
        ["header logo", w.settings.headerLogo ? "custom" : "default"],
        ["background", w.settings.headerBackground ?? "default"],
        ["text", w.settings.headerText ?? "default"],
        ["accent", w.settings.headerAccent ?? "default"],
        ["created", when(w.createdAt)],
      ],
      ctx.out.style,
    ),
  ];
  if (w.domainRecord && !w.domainVerified) {
    lines.push(
      `${ctx.out.style.dim("Add this DNS record, then run `agenticpages workspaces domain verify`:")}\n  ${w.domainRecord.type} ${w.domainRecord.name} -> ${w.domainRecord.value}`,
    );
  }
  return lines.join("\n");
};

const membersTable = (rows: Member[], ctx: Ctx) =>
  rows.length > 0
    ? table(
        ["ID", "EMAIL", "NAME", "ROLE", "STATUS", "SINCE"],
        rows.map((m) => [
          m.id,
          m.email,
          m.name ?? "-",
          m.role,
          m.status,
          when(m.joinedAt ?? m.createdAt),
        ]),
        ctx.out.style,
      )
    : none(ctx, "No members.");

const threadsText = (threads: Thread[], ctx: Ctx) =>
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

async function readLogo(ctx: Ctx, file: string | null | undefined) {
  if (!file) return file;
  const mime = new Map([
    [".png", "png"],
    [".jpg", "jpeg"],
    [".jpeg", "jpeg"],
    [".webp", "webp"],
  ]).get(extname(file).toLowerCase());
  if (!mime) throw new UsageError("Choose a PNG, JPEG or WebP logo.");
  const path = resolve(ctx.io.cwd, file);
  const info = await stat(path);
  if (!info.isFile() || info.size > 65_536) throw new UsageError("Use a logo file up to 64 KiB.");
  return `data:image/${mime};base64,${(await readFile(path)).toString("base64")}`;
}

const settingsFlags: FlagSpec[] = [
  {
    name: "subdomain",
    type: "string",
    value: "<label>",
    description: "Change all page links. After a change, wait 24 hours before changing again.",
  },
  {
    name: "confirm-subdomain",
    type: "string",
    value: "<label>",
    description: "Confirm the new label after reviewing the effects on shared links.",
  },
  {
    name: "header-logo",
    type: "string",
    value: "<file>",
    description: 'PNG, JPEG or WebP, up to 64 KiB. Recommended 320 × 64 px. Use "" to reset.',
  },
  ...["background", "text", "accent"].map((part) => ({
    name: `header-${part}`,
    type: "string" as const,
    value: "<hex>",
    description: `Header ${part} color in #RRGGBB. Use "" to reset.`,
  })),
  { name: "name", type: "string", value: "<text>", description: "New workspace name." },
  {
    name: "allow-join",
    type: "boolean",
    negatable: true,
    description: "Let people with a verified work email join without an invitation.",
  },
  {
    name: "domain-sharing",
    type: "boolean",
    negatable: true,
    description: "Allow sharing pages with everyone at the work domain.",
  },
  {
    name: "client-access",
    type: "boolean",
    negatable: true,
    description: "Allow inviting people outside the workspace, and public or email-gated pages.",
  },
  {
    name: "detailed-analytics",
    type: "boolean",
    negatable: true,
    description:
      "Measure views, clicks, sign-ins and first invitation image loads when page analytics is enabled.",
  },
  {
    name: "analytics",
    type: "boolean",
    negatable: true,
    description: "Count page views in the viewer.",
  },
  { name: "comments", type: "boolean", negatable: true, description: "Allow comments on pages." },
  {
    name: "comment-visibility",
    type: "string",
    value: "<all|own>",
    description: "all: everyone sees every comment. own: readers see their own and the team's.",
  },
  {
    name: "header-name",
    type: "boolean",
    negatable: true,
    description: "Show the page name in the viewer header.",
  },
  {
    name: "header-label",
    type: "string",
    value: "<text>",
    description: 'Company name in the viewer header (34 characters, "" clears).',
  },
  {
    name: "header-notice",
    type: "string",
    value: "<text>",
    description: 'Short notice in the viewer header (32 characters, "" clears).',
  },
];

export const TEAM_COMMANDS: Command[] = [
  // --- workspaces ---
  {
    path: "workspaces list",
    summary: "List your workspaces. The current one is marked.",
    ops: ["listWorkspaces"],
    args: [],
    flags: [],
    examples: ["agenticpages workspaces list"],
    async run(ctx) {
      const res = await ctx.api.request<{ workspaces: Workspace[] }>("GET", "/api/workspaces");
      ctx.out.data(
        res,
        () =>
          table(
            ["", "ID", "NAME", "ROLE", "MEMBERS", "DOMAIN"],
            res.workspaces.map((w) => [
              w.current ? "*" : "",
              w.id,
              w.name + (w.personal ? " (personal)" : ""),
              w.role,
              String(w.memberCount ?? "-"),
              w.domain ?? "-",
            ]),
            ctx.out.style,
          ),
        () => res.workspaces.map((w) => w.id).join("\n"),
      );
    },
  },
  {
    path: "workspaces joinable",
    summary: "List workspaces you can join with your verified work email.",
    ops: ["listJoinableWorkspaces"],
    args: [],
    flags: [],
    examples: ["agenticpages workspaces joinable"],
    async run(ctx) {
      const res = await ctx.api.request<{
        workspaces: {
          id: string;
          name: string;
          domain: string | null;
          memberCount?: number;
        }[];
      }>("GET", "/api/workspaces/joinable");
      ctx.out.data(
        res,
        () =>
          res.workspaces.length > 0
            ? table(
                ["ID", "NAME", "DOMAIN"],
                res.workspaces.map((w) => [w.id, w.name, w.domain ?? "-"]),
                ctx.out.style,
              )
            : none(ctx, "None. Ask a workspace admin to invite you."),
        () => res.workspaces.map((w) => w.id).join("\n"),
      );
    },
  },
  {
    path: "workspaces create",
    summary: "Create a team workspace. You own it and it becomes your current one.",
    ops: ["createWorkspace"],
    args: [{ name: "name", required: true, description: "Workspace name, e.g. your company." }],
    flags: [],
    examples: ['agenticpages workspaces create "Acme"'],
    async run(ctx) {
      const res = await ctx.api.request<{ workspace: Workspace }>("POST", "/api/workspaces", {
        json: { name: ctx.arg("name") },
      });
      ctx.out.data(
        res,
        () => `Created ${res.workspace.name}.\n\n${wsBlock(res.workspace, ctx)}`,
        () => res.workspace.id,
      );
    },
  },
  {
    path: "workspaces get",
    summary: "Show a workspace and its settings.",
    ops: ["getWorkspace"],
    args: [{ name: "workspace", description: "Workspace id. Default: the current one." }],
    flags: [],
    examples: [
      "agenticpages workspaces get",
      "agenticpages workspaces get ws_a1b2c3d4e5f6g7h8 --json",
    ],
    async run(ctx) {
      const res = await ctx.api.request<{ workspace: Workspace }>(
        "GET",
        `/api/workspaces/${enc(ctx.optArg("workspace") ?? "current")}`,
      );
      ctx.out.data(
        res,
        () => wsBlock(res.workspace, ctx),
        () => res.workspace.id,
      );
    },
  },
  {
    path: "workspaces update",
    summary: "Change workspace settings (owners and admins).",
    ops: ["updateWorkspace"],
    args: [],
    flags: [wsFlag, ...settingsFlags],
    examples: [
      "agenticpages workspaces update --no-client-access",
      'agenticpages workspaces update --comment-visibility own --header-label "Acme Inc."',
    ],
    async run(ctx) {
      const vis = ctx.str("comment-visibility");
      if (vis !== undefined && vis !== "all" && vis !== "own") {
        throw new UsageError(`--comment-visibility must be all or own (got "${vis}")`);
      }
      const text = (flag: string) => {
        const v = ctx.str(flag);
        return v === undefined ? undefined : v.trim() === "" ? null : v;
      };
      const workspaceSubdomain = ctx.str("subdomain");
      const confirmSubdomain = ctx.str("confirm-subdomain");
      if (
        workspaceSubdomain !== undefined &&
        (!workspaceSubdomain.trim() ||
          workspaceSubdomain.trim().toLowerCase() !== confirmSubdomain?.trim().toLowerCase())
      ) {
        throw new UsageError(
          "All page links will change. Old links will stop working and the workspace cannot be renamed again for 24 hours.",
          "Repeat the new label with --confirm-subdomain to proceed.",
        );
      }
      if (workspaceSubdomain === undefined && confirmSubdomain !== undefined) {
        throw new UsageError("Include --subdomain with --confirm-subdomain.");
      }
      const json = {
        headerLogo: await readLogo(ctx, text("header-logo")),
        headerBackground: text("header-background"),
        headerText: text("header-text"),
        headerAccent: text("header-accent"),
        workspaceSubdomain,
        confirmSubdomain,
        name: ctx.str("name"),
        allowJoin: ctx.bool("allow-join"),
        domainSharing: ctx.bool("domain-sharing"),
        clientAccess: ctx.bool("client-access"),
        analyticsEnabled: ctx.bool("analytics"),
        detailedAnalytics: ctx.bool("detailed-analytics"),
        commentsEnabled: ctx.bool("comments"),
        commentVisibility: vis,
        headerShowName: ctx.bool("header-name"),
        headerLabel: text("header-label"),
        headerNotice: text("header-notice"),
      };
      if (Object.values(json).every((v) => v === undefined)) {
        throw new UsageError(
          "Nothing to change",
          "Pass at least one setting flag. See `agenticpages workspaces update --help`.",
        );
      }
      const res = await ctx.api.request<{ workspace: Workspace }>(
        "PATCH",
        `/api/workspaces/${ws(ctx)}`,
        { json },
      );
      ctx.out.data(res, () => `Updated.\n\n${wsBlock(res.workspace, ctx)}`);
    },
  },
  {
    path: "workspaces delete",
    summary: "Delete an empty team workspace (owner only).",
    ops: ["deleteWorkspace"],
    args: [wsArg],
    flags: [],
    examples: ["agenticpages workspaces delete ws_a1b2c3d4e5f6g7h8 --yes"],
    async run(ctx) {
      await ctx.confirm(`Delete workspace ${ctx.arg("workspace")}? Its members lose access.`);
      const res = await ctx.api.request("DELETE", `/api/workspaces/${enc(ctx.arg("workspace"))}`);
      ctx.out.data(res, () => "Deleted.");
    },
  },
  {
    path: "workspaces switch",
    summary: "Make a workspace your current one (for the CLI and the console).",
    ops: ["switchWorkspace"],
    args: [wsArg],
    flags: [],
    examples: ["agenticpages workspaces switch ws_a1b2c3d4e5f6g7h8"],
    async run(ctx) {
      const res = await ctx.api.request<{ workspace: Workspace }>(
        "POST",
        `/api/workspaces/${enc(ctx.arg("workspace"))}/switch`,
      );
      ctx.out.data(
        res,
        () => `Now working in ${res.workspace.name}.`,
        () => res.workspace.id,
      );
    },
  },
  {
    path: "workspaces join",
    summary: "Join a workspace that allows people with your work email.",
    ops: ["joinWorkspace"],
    args: [wsArg],
    flags: [],
    examples: ["agenticpages workspaces join ws_a1b2c3d4e5f6g7h8"],
    async run(ctx) {
      const res = await ctx.api.request<{ workspace: Workspace }>(
        "POST",
        `/api/workspaces/${enc(ctx.arg("workspace"))}/join`,
      );
      ctx.out.data(
        res,
        () => `Joined ${res.workspace.name}.`,
        () => res.workspace.id,
      );
    },
  },
  {
    path: "workspaces leave",
    summary: "Leave a workspace. Your pages stay there.",
    ops: ["leaveWorkspace"],
    args: [wsArg],
    flags: [],
    examples: ["agenticpages workspaces leave ws_a1b2c3d4e5f6g7h8 --yes"],
    async run(ctx) {
      await ctx.confirm(`Leave workspace ${ctx.arg("workspace")}? Your pages stay in it.`);
      const res = await ctx.api.request(
        "POST",
        `/api/workspaces/${enc(ctx.arg("workspace"))}/leave`,
      );
      ctx.out.data(res, () => "You left the workspace.");
    },
  },
  {
    path: "workspaces domain set",
    summary: "Set the workspace's work domain. Prints the DNS record that proves it.",
    ops: ["setWorkspaceDomain"],
    args: [
      {
        name: "domain",
        required: true,
        description: "Your company's email domain, e.g. acme.com.",
      },
    ],
    flags: [wsFlag],
    examples: ["agenticpages workspaces domain set acme.com"],
    async run(ctx) {
      const res = await ctx.api.request<{ workspace: Workspace }>(
        "PUT",
        `/api/workspaces/${ws(ctx)}/domain`,
        { json: { domain: ctx.arg("domain") } },
      );
      ctx.out.data(res, () => wsBlock(res.workspace, ctx));
    },
  },
  {
    path: "workspaces domain verify",
    summary: "Check the domain's DNS record now.",
    ops: ["verifyWorkspaceDomain"],
    args: [],
    flags: [wsFlag],
    examples: ["agenticpages workspaces domain verify"],
    async run(ctx) {
      const res = await ctx.api.request<{ workspace: Workspace }>(
        "POST",
        `/api/workspaces/${ws(ctx)}/domain/verify`,
      );
      ctx.out.data(res, () =>
        res.workspace.domainVerified
          ? `${res.workspace.domain} is verified.`
          : `Not verified yet.\n\n${wsBlock(res.workspace, ctx)}`,
      );
    },
  },
  {
    path: "workspaces domain remove",
    summary: "Remove the work domain.",
    ops: ["removeWorkspaceDomain"],
    args: [],
    flags: [wsFlag],
    examples: ["agenticpages workspaces domain remove --yes"],
    async run(ctx) {
      await ctx.confirm(
        "Remove the work domain? Domain sharing and joining with a work email stop.",
      );
      const res = await ctx.api.request("DELETE", `/api/workspaces/${ws(ctx)}/domain`);
      ctx.out.data(res, () => "Removed.");
    },
  },

  // --- members and activity ---
  {
    path: "members list",
    summary: "List a workspace's members and invitations.",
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
      const res = await ctx.api.request<{ members: Member[] }>(
        "GET",
        `/api/workspaces/${ws(ctx)}/members`,
        { query: { page: ctx.num("page"), limit: ctx.num("limit") } },
      );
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
      const res = await ctx.api.request<{
        members: Member[];
        skipped: { email: string; reason: string }[];
      }>("POST", `/api/workspaces/${ws(ctx)}/members`, {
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
      const res = await ctx.api.request<{ member: Member }>(
        "PATCH",
        `/api/workspaces/${ws(ctx)}/members/${enc(ctx.arg("member"))}`,
        { json: { role } },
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
      );
      ctx.out.data(res, () => "Removed.");
    },
  },
  {
    path: "activity list",
    summary: "Show the workspace's activity feed (owners and admins).",
    ops: ["listActivity"],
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
    examples: ["agenticpages activity list --limit 50"],
    async run(ctx) {
      const res = await ctx.api.request<{
        activity: {
          actorEmail: string;
          action: string;
          targetName: string | null;
          createdAt: string;
        }[];
      }>("GET", `/api/workspaces/${ws(ctx)}/activity`, {
        query: { page: ctx.num("page"), limit: ctx.num("limit") },
      });
      ctx.out.data(res, () =>
        res.activity.length > 0
          ? table(
              ["WHEN", "WHO", "WHAT", "ITEM"],
              res.activity.map((a) => [
                when(a.createdAt),
                a.actorEmail,
                a.action,
                a.targetName ?? "-",
              ]),
              ctx.out.style,
            )
          : none(ctx, "No activity yet."),
      );
    },
  },

  // --- pages directory ---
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
        description: "all (default drive), sites (all drives), starred or archive.",
      },
      {
        name: "folder",
        type: "string",
        value: "<id>",
        description: "Folder or drive in the all view.",
      },
      { name: "page", type: "number", value: "<n>", description: "Page number, starting at 1." },
      {
        name: "limit",
        type: "number",
        value: "<n>",
        description: "Rows per page, 1 to 100. Default 25.",
      },
    ],
    examples: [
      "agenticpages pages rows --view sites",
      "agenticpages pages rows --view starred --limit 10",
    ],
    async run(ctx) {
      const res = await ctx.api.request<{
        pages: Pick<PageItem, "id" | "name" | "role" | "updatedAt">[];
        page: { page: number; pages: number };
      }>("GET", `/api/workspaces/${ws(ctx)}/pages/rows`, {
        query: {
          view: ctx.str("view"),
          folder: ctx.str("folder"),
          page: ctx.num("page"),
          limit: ctx.num("limit"),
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
      const res = await ctx.api.request<{
        source: string;
        items: ({ id: string } & Record<string, unknown>)[];
      }>("GET", `/api/workspaces/${ws(ctx)}/pages/metrics/${enc(ctx.arg("metric"))}`, {
        query: { ids: ctx.arg("ids") },
      });
      ctx.out.data(res, () => {
        if (res.items.length === 0) return none(ctx, "No accessible pages for this metric.");
        const fields = Object.keys(res.items[0]!).filter((key) => key !== "id");
        const value = (key: string, v: unknown) =>
          v == null ? "-" : key === "owner" ? who(v as Person) : String(v);
        return table(
          ["ID", ...fields],
          res.items.map((row) => [row.id, ...fields.map((k) => value(k, row[k]))]),
          ctx.out.style,
        );
      });
    },
  },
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
        description: "Search every page and folder you can open.",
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
      const res = await ctx.api.request<{
        breadcrumb: { name: string }[];
        folders: FolderItem[];
        pages: PageItem[];
      }>("GET", `/api/workspaces/${ws(ctx)}/pages`, {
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
          const rows = [
            ...res.folders.map((f) => [
              f.starred ? "★" : "",
              f.id,
              `${f.name}/`,
              f.kind,
              who(f.owner),
              `${f.pageCount} pages`,
              "-",
              when(f.updatedAt),
            ]),
            ...res.pages.map((p) => [
              p.starred ? "★" : "",
              p.id,
              p.name,
              p.kind,
              who(p.owner),
              p.accessLevel,
              `${p.commentCount}`,
              when(p.updatedAt),
            ]),
          ];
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
    args: [{ name: "page", required: true, description: "The page's address, e.g. q3-review." }],
    flags: [],
    examples: ["agenticpages pages open q3-review", "agenticpages pages open q3-review --json"],
    async run(ctx) {
      const res = await ctx.api.request<{
        access: string;
        role: string;
        page: { name: string; viewerUrl: string; url: string } | null;
        comments: { enabled: boolean; count: number };
      }>("GET", `/api/view/${enc(ctx.arg("page"))}`, { query: { track: "false" } });
      ctx.out.data(
        res,
        () =>
          res.page
            ? details(
                [
                  ["page", res.page.name],
                  ["open", res.page.viewerUrl],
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
  {
    path: "dashboard",
    summary: "Your numbers, pages to continue, recent comments and pages shared with you.",
    ops: ["getDashboard"],
    args: [],
    flags: [wsFlag],
    examples: ["agenticpages dashboard", "agenticpages dashboard --json"],
    async run(ctx) {
      const res = await ctx.api.request<{
        stats: { myPages: number; views: number; openComments: number; starred: number };
        continue: (PageItem & { lastOpenedAt: string })[];
        recentComments: {
          pageName: string;
          authorEmail: string;
          authorName: string | null;
          body: string;
          createdAt: string;
        }[];
        shared: PageItem[];
      }>("GET", `/api/workspaces/${ws(ctx)}/dashboard`);
      ctx.out.data(res, () =>
        [
          details(
            [
              ["my pages", res.stats.myPages],
              ["views (30 days)", res.stats.views],
              ["open comments", res.stats.openComments],
              ["starred", res.stats.starred],
            ],
            ctx.out.style,
          ),
          res.continue.length > 0
            ? `\n${ctx.out.style.bold("Continue")}\n${table(
                ["PAGE", "OPENED"],
                res.continue.map((p) => [p.name, when(p.lastOpenedAt)]),
                ctx.out.style,
              )}`
            : "",
          res.recentComments.length > 0
            ? `\n${ctx.out.style.bold("Recent comments")}\n${res.recentComments.map((m) => `  ${m.authorName ?? m.authorEmail} on ${m.pageName}: ${m.body}`).join("\n")}`
            : "",
          res.shared.length > 0
            ? `\n${ctx.out.style.bold("Shared with you")}\n${table(
                ["PAGE", "OWNER"],
                res.shared.map((p) => [p.name, who(p.owner)]),
                ctx.out.style,
              )}`
            : "",
        ]
          .filter(Boolean)
          .join("\n"),
      );
    },
  },

  {
    path: "drives list",
    summary:
      "List drives and your role. Your Personal Drive appears first. Workspace owners and admins can read other members’ Personal Drives and private pages.",
    ops: ["listDrives"],
    args: [],
    flags: [
      wsFlag,
      { name: "page", type: "number", value: "<n>", description: "Page number." },
      { name: "limit", type: "number", value: "<n>", description: "Rows per page." },
    ],
    examples: [
      "agenticpages drives list",
      "agenticpages drives list --workspace ws_a1b2c3d4e5f6g7h8 --json",
    ],
    async run(ctx) {
      const data = await ctx.api.request<{
        drives: {
          id: string;
          name: string;
          role: string;
          memberCount: number;
          owner?: Person;
        }[];
      }>("GET", `/api/workspaces/${ws(ctx)}/drives`, {
        query: { page: ctx.num("page"), limit: ctx.num("limit") },
      });
      ctx.out.data(
        data,
        () =>
          table(
            ["ID", "DRIVE", "ROLE", "OWNER", "MEMBERS"],
            data.drives.map((d) => [
              d.id,
              d.name,
              d.role,
              d.owner ? who(d.owner) : "-",
              d.owner ? String(d.memberCount) : "-",
            ]),
            ctx.out.style,
          ),
        () => data.drives.map((d) => d.id).join("\n"),
      );
    },
  },
  {
    path: "drives join",
    summary: "Join an open shared drive as an editor. Personal drives cannot be joined.",
    ops: ["joinDrive"],
    args: [{ name: "drive", required: true, description: "Drive ID." }],
    flags: [wsFlag],
    examples: ["agenticpages drives join dr_fd_example"],
    async run(ctx) {
      const data = await ctx.api.request<{ ok: boolean }>(
        "POST",
        `/api/workspaces/${ws(ctx)}/drives/${enc(ctx.arg("drive"))}/join`,
      );
      ctx.out.data(
        data,
        () => "Joined drive.",
        () => ctx.arg("drive"),
      );
    },
  },
  // --- folders and drives ---
  {
    path: "folders create",
    summary: "Create a folder or shared drive. The name Personal Drive is reserved.",
    ops: ["createFolder"],
    args: [{ name: "name", required: true, description: "Folder name." }],
    flags: [
      wsFlag,
      { name: "drive", type: "boolean", description: "Create a drive instead of a folder." },
      {
        name: "in",
        type: "string",
        value: "<drive>",
        description: "Drive id to put the folder in.",
      },
    ],
    examples: [
      'agenticpages folders create "Q3 reviews"',
      'agenticpages folders create "Sales" --drive',
      'agenticpages folders create "Decks" --in fd_a1b2c3d4e5f6g7h8',
    ],
    async run(ctx) {
      const res = await ctx.api.request<{ folder: FolderItem }>(
        "POST",
        `/api/workspaces/${ws(ctx)}/folders`,
        {
          json: {
            name: ctx.arg("name"),
            kind: ctx.bool("drive") ? "drive" : "folder",
            parentId: ctx.str("in"),
          },
        },
      );
      ctx.out.data(
        res,
        () => `Created ${res.folder.kind} ${res.folder.name} (${res.folder.id}).`,
        () => res.folder.id,
      );
    },
  },
  {
    path: "folders get",
    summary: "Show a folder or drive and who it is shared with.",
    ops: ["getFolder"],
    args: [folderArg],
    flags: [],
    examples: ["agenticpages folders get fd_a1b2c3d4e5f6g7h8"],
    async run(ctx) {
      const res = await ctx.api.request<{
        folder: FolderItem;
        members: { id: string; email: string; name: string | null; role: string }[];
      }>("GET", `/api/folders/${enc(ctx.arg("folder"))}`);
      ctx.out.data(res, () =>
        [
          details(
            [
              ["id", res.folder.id],
              ["name", res.folder.name],
              ["type", res.folder.kind],
              ["owner", who(res.folder.owner)],
              ["your role", res.folder.role],
              ["pages", res.folder.pageCount],
            ],
            ctx.out.style,
          ),
          res.members.length > 0
            ? `\n${table(
                ["ID", "EMAIL", "ROLE"],
                res.members.map((m) => [m.id, m.email, m.role]),
                ctx.out.style,
              )}`
            : none(ctx, "\nNot shared with anyone."),
        ].join("\n"),
      );
    },
  },
  {
    path: "folders rename",
    summary: "Rename a folder or shared drive. Personal Drive has a fixed, reserved name.",
    ops: ["updateFolder"],
    args: [folderArg, { name: "name", required: true, description: "The new name." }],
    flags: [],
    examples: ['agenticpages folders rename fd_a1b2c3d4e5f6g7h8 "Q4 reviews"'],
    async run(ctx) {
      const res = await ctx.api.request<{ folder: FolderItem }>(
        "PATCH",
        `/api/folders/${enc(ctx.arg("folder"))}`,
        { json: { name: ctx.arg("name") } },
      );
      ctx.out.data(res, () => `Renamed to ${res.folder.name}.`);
    },
  },
  {
    path: "folders delete",
    summary:
      "Delete a folder or shared drive. Its pages move up a level. Personal Drive cannot be deleted.",
    ops: ["deleteFolder"],
    args: [folderArg],
    flags: [],
    examples: ["agenticpages folders delete fd_a1b2c3d4e5f6g7h8 --yes"],
    async run(ctx) {
      await ctx.confirm(`Delete ${ctx.arg("folder")}? Its pages are kept and move up a level.`);
      const res = await ctx.api.request("DELETE", `/api/folders/${enc(ctx.arg("folder"))}`);
      ctx.out.data(res, () => "Deleted.");
    },
  },
  {
    path: "folders share",
    summary:
      "Share a folder or drive with a workspace member. Personal Drive and its folders cannot be shared.",
    ops: ["addFolderMember"],
    args: [
      folderArg,
      { name: "email", required: true, description: "A workspace member's email." },
    ],
    flags: [
      {
        name: "role",
        type: "string",
        value: "<viewer|editor>",
        description: "Their role. Default viewer.",
      },
    ],
    examples: ["agenticpages folders share fd_a1b2c3d4e5f6g7h8 ana@acme.com --role editor"],
    async run(ctx) {
      const role = ctx.str("role") ?? "viewer";
      if (role !== "viewer" && role !== "editor") {
        throw new UsageError(`--role must be viewer or editor (got "${role}")`);
      }
      const res = await ctx.api.request<{ member: { id: string; email: string; role: string } }>(
        "POST",
        `/api/folders/${enc(ctx.arg("folder"))}/members`,
        { json: { email: ctx.arg("email"), role } },
      );
      ctx.out.data(
        res,
        () => `Shared with ${res.member.email} as ${res.member.role} (${res.member.id}).`,
        () => res.member.id,
      );
    },
  },
  {
    path: "folders role",
    summary: "Change someone's role on a folder or drive.",
    ops: ["updateFolderMember"],
    args: [
      folderArg,
      {
        name: "member",
        required: true,
        description: "Folder member id (fm_...) from `folders get`.",
      },
      { name: "role", required: true, description: "viewer or editor." },
    ],
    flags: [],
    examples: ["agenticpages folders role fd_a1b2c3d4e5f6g7h8 fm_a1b2c3d4e5f6g7h8 editor"],
    async run(ctx) {
      const role = ctx.arg("role");
      if (role !== "viewer" && role !== "editor") {
        throw new UsageError(`<role> must be viewer or editor (got "${role}")`);
      }
      const res = await ctx.api.request<{ member: { email: string; role: string } }>(
        "PATCH",
        `/api/folders/${enc(ctx.arg("folder"))}/members/${enc(ctx.arg("member"))}`,
        { json: { role } },
      );
      ctx.out.data(res, () => `${res.member.email} is now ${res.member.role}.`);
    },
  },
  {
    path: "folders unshare",
    summary: "Stop sharing a folder or drive with someone.",
    ops: ["removeFolderMember"],
    args: [
      folderArg,
      {
        name: "member",
        required: true,
        description: "Folder member id (fm_...) from `folders get`.",
      },
    ],
    flags: [],
    examples: ["agenticpages folders unshare fd_a1b2c3d4e5f6g7h8 fm_a1b2c3d4e5f6g7h8"],
    async run(ctx) {
      const res = await ctx.api.request(
        "DELETE",
        `/api/folders/${enc(ctx.arg("folder"))}/members/${enc(ctx.arg("member"))}`,
      );
      ctx.out.data(res, () => "Removed.");
    },
  },

  // --- stars ---
  {
    path: "stars add",
    summary: "Star a page or folder.",
    ops: ["addStar"],
    args: [
      { name: "item", required: true, description: "Page id (st_...) or folder id (fd_...)." },
    ],
    flags: [],
    examples: [
      "agenticpages stars add st_a1b2c3d4e5f6g7h8",
      "agenticpages stars add fd_a1b2c3d4e5f6g7h8",
    ],
    async run(ctx) {
      const id = ctx.arg("item");
      const res = await ctx.api.request("PUT", "/api/stars", {
        json: { type: id.startsWith("fd_") ? "folder" : "page", id },
      });
      ctx.out.data(res, () => "Starred.");
    },
  },
  {
    path: "stars remove",
    summary: "Unstar a page or folder.",
    ops: ["removeStar"],
    args: [
      { name: "item", required: true, description: "Page id (st_...) or folder id (fd_...)." },
    ],
    flags: [],
    examples: ["agenticpages stars remove st_a1b2c3d4e5f6g7h8"],
    async run(ctx) {
      const id = ctx.arg("item");
      const res = await ctx.api.request(
        "DELETE",
        `/api/stars/${id.startsWith("fd_") ? "folder" : "page"}/${enc(id)}`,
      );
      ctx.out.data(res, () => "Unstarred.");
    },
  },

  // --- comments ---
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
      const res = await ctx.api.request<{ enabled: boolean; threads: Thread[] }>(
        "GET",
        `/api/sites/${pageRef(ctx)}/comments`,
        { query: { status: ctx.str("status") } },
      );
      ctx.out.data(
        res,
        () =>
          res.enabled
            ? res.threads.length
              ? threadsText(res.threads, ctx)
              : none(ctx, "No comments.")
            : none(ctx, "Comments are off in this workspace."),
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
      const res = await ctx.api.request<{ thread: Thread }>(
        "POST",
        `/api/sites/${pageRef(ctx)}/comments`,
        {
          json: {
            body: ctx.arg("text"),
            parentId: ctx.str("reply-to"),
            path: ctx.str("path"),
            internal: ctx.bool("internal"),
          },
        },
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
      const res = await ctx.api.request<{ thread: Thread }>(
        "PATCH",
        `/api/comments/${enc(ctx.arg("comment"))}`,
        { json },
      );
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
      const res = await ctx.api.request("DELETE", `/api/comments/${enc(ctx.arg("comment"))}`);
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
      const res = await ctx.api.request<{
        stats: { open: number; internal: number; resolved: number };
        groups: {
          page: { name: string; viewerUrl: string };
          open: number;
          total: number;
          threads: Thread[];
        }[];
      }>("GET", `/api/workspaces/${ws(ctx)}/comments`, {
        query: { filter: ctx.str("filter"), mine: ctx.bool("mine") ? "true" : undefined },
      });
      ctx.out.data(res, () =>
        res.groups.length > 0
          ? res.groups
              .map(
                (g) =>
                  `${ctx.out.style.bold(g.page.name)} ${ctx.out.style.dim(`${g.open} open of ${g.total}  ${g.page.viewerUrl}`)}\n${threadsText(g.threads, ctx).replaceAll(/^/gm, "  ")}`,
              )
              .join("\n\n")
          : none(ctx, "No comments here."),
      );
    },
  },

  // --- insights ---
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
      const res = await ctx.api.request<{
        stats: { active: number; invited: number; views: number };
        visitors: Visitor[];
      }>("GET", `/api/workspaces/${ws(ctx)}/visitors`, {
        query: { status: ctx.str("status"), q: ctx.str("search") },
      });
      const source = (v: Visitor) =>
        v.source.type === "invited"
          ? `Invited${v.source.by ? ` by ${v.source.by}` : ""}`
          : v.source.type === "comment"
            ? "Public comment"
            : "Email link";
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
                  res.visitors.map((v) => [
                    v.email,
                    v.name ?? "-",
                    v.status,
                    source(v),
                    v.lastPage?.name ?? "-",
                    String(v.views),
                    String(v.comments),
                    when(v.lastSeenAt),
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
      const res = await ctx.api.request<{
        visitor: Visitor;
        pages: {
          page: { name: string };
          views: number;
          lastAt: string | null;
          comments: number;
          invited: boolean;
        }[];
        recentComments: { page: { name: string }; body: string; createdAt: string }[];
      }>("GET", `/api/workspaces/${ws(ctx)}/visitors/${enc(ctx.arg("email"))}`);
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
                res.pages.map((p) => [
                  p.page.name,
                  p.invited ? "yes" : "",
                  String(p.views),
                  String(p.comments),
                  when(p.lastAt),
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
      const res = await ctx.api.request<{
        items: {
          at: number;
          type: string;
          siteName: string;
          device: string | null;
          browser: string | null;
          platform: string | null;
          path: string | null;
          target: string | null;
          version: number | null;
          commentId: string | null;
        }[];
        nextCursor: string | null;
      }>("GET", `/api/workspaces/${ws(ctx)}/visitors/${enc(ctx.arg("email"))}/timeline`, { query });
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
          ...res.items.map((r) =>
            [
              new Date(r.at).toISOString(),
              labels[r.type] ?? r.type,
              r.siteName,
              r.version == null ? null : `v${r.version}`,
              r.path,
              r.target,
              r.commentId,
              r.device,
              r.browser,
              r.platform,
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
  {
    path: "analytics devices",
    summary: "Device breakdown for the dashboard or one external visitor (admins).",
    ops: ["getWorkspaceDevices"],
    args: [],
    flags: [
      wsFlag,
      deviceDays,
      filterSite,
      {
        name: "source",
        type: "string",
        value: "<viewer|measured>",
        description: "Viewer opens or measured views. Defaults to the dashboard source.",
      },
      {
        name: "kind",
        type: "string",
        value: "<type>",
        description: "page, website, presentation or app.",
      },
      { name: "visitor", type: "string", value: "<email>", description: "One external visitor." },
    ],
    examples: [
      "agenticpages analytics devices --source viewer",
      "agenticpages analytics devices --visitor ana@client.com --days 30 --json",
    ],
    async run(ctx) {
      await showDevices(ctx, `/api/workspaces/${ws(ctx)}/devices`);
    },
  },
  {
    path: "sites devices",
    summary: "Viewer opens by device (page editors and managers).",
    ops: ["getPageDevices"],
    args: [siteArg],
    flags: [deviceDays],
    examples: ["agenticpages sites devices q3-review --days 7"],
    async run(ctx) {
      await showDevices(
        ctx,
        `/api/sites/${enc(await resolveSite(ctx.api, ctx.arg("site")))}/devices`,
        true,
      );
    },
  },
  {
    path: "analytics dashboard",
    summary: "Daily traffic, sites and open threads for workspace admins.",
    ops: ["getWorkspaceDashboard"],
    args: [],
    flags: [
      wsFlag,
      {
        name: "group",
        type: "string",
        value: "<day|site|threads>",
        description: "Daily series (default), site ranking or unresolved discussions.",
      },
      {
        name: "source",
        type: "string",
        value: "<viewer|measured>",
        description: "Viewer opens or measured views. Defaults to the workspace setting.",
      },
      {
        name: "kind",
        type: "string",
        value: "<type>",
        description: "page, website, presentation or app.",
      },
      {
        name: "q",
        type: "string",
        value: "<name>",
        description: "Search by site name in site or threads.",
      },
      {
        name: "days",
        type: "number",
        value: "<7|30|90>",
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
        description: "Continue with nextCursor.",
      },
    ],
    examples: [
      "agenticpages analytics dashboard --days 30 --group site",
      "agenticpages analytics dashboard --source measured --limit 90 --days 90 --json",
    ],
    async run(ctx) {
      const query: Record<string, string> = {};
      for (const k of ["group", "source", "kind", "q", "days", "limit", "cursor"]) {
        const v = k === "days" || k === "limit" ? ctx.num(k) : ctx.str(k);
        if (v !== undefined) query[k] = String(v);
      }
      type Counts = { views: number; matched: number; clicks: number | null };
      const res = await ctx.api.request<{
        source: string;
        days: number;
        total: Counts | null;
        previous: Counts | null;
        items: (Counts & { label: string; openThreads: number | null })[];
        nextCursor: string | null;
      }>("GET", `/api/workspaces/${ws(ctx)}/dashboard/traffic`, { query });
      const format = (r: Counts) =>
        r.clicks === null
          ? `${r.views} opens · ${r.matched} known`
          : `${r.views} views · ${r.matched} with a click · ${r.clicks} clicks`;
      ctx.out.data(res, () =>
        [
          `${res.days} days · ${res.source}`,
          res.total && `Total  ${format(res.total)}`,
          res.previous && `Previous  ${format(res.previous)}`,
          ...res.items.map(
            (r) =>
              `${r.label}  ${format(
                r,
              )}${r.openThreads === null ? "" : " · " + r.openThreads + " open threads"}`,
          ),
          res.items.length > 0 ? "" : "No sites.",
          res.nextCursor ? `Continue with --cursor ${res.nextCursor}` : "",
        ]
          .filter(Boolean)
          .join("\n"),
      );
    },
  },
  {
    path: "analytics report",
    summary: "Measured views, clicks and email sign-ins for workspace admins.",
    ops: ["getVisitorReport"],
    args: [],
    flags: [
      wsFlag,
      {
        name: "group",
        type: "string",
        value: "<dimension>",
        description:
          "total, day, hour, site, auth, page, version, target, browser, device, platform, country, region, city, language, viewport, source, visitor, session, browserId or timeline.",
      },
      {
        name: "days",
        type: "number",
        value: "<7|30|90>",
        description: "UTC days. Default 30. Detail limited to 30.",
      },
      {
        name: "limit",
        type: "number",
        value: "<rows>",
        description: "Page size, 1 to 100. Default 25.",
      },
      ...["site", "folder", "visitor", "session", "cursor"].map((name) => ({
        name,
        type: "string" as const,
        value: "<value>",
        description:
          name === "cursor"
            ? "Continue from nextCursor."
            : name === "visitor"
              ? "Verified email."
              : "Filter by " + name + " id.",
      })),
    ],
    examples: [
      "agenticpages analytics report --group site --days 30",
      "agenticpages analytics report --group timeline --limit 10 --json",
    ],
    async run(ctx) {
      const query: Record<string, string> = {};
      for (const k of [
        "group",
        "site",
        "folder",
        "visitor",
        "session",
        "cursor",
        "limit",
        "days",
      ]) {
        const v = k === "days" || k === "limit" ? ctx.num(k) : ctx.str(k);
        if (v !== undefined) query[k] = String(v);
      }
      const res = await ctx.api.request<{
        items: Record<string, string | number | null>[];
        nextCursor: string | null;
        days: number;
        enabled: boolean;
      }>("GET", `/api/workspaces/${ws(ctx)}/reports`, { query });
      ctx.out.data(res, () =>
        [
          `${res.days} days · ${res.enabled ? "Measuring" : "Paused"}`,
          ...res.items.map((item) =>
            details(
              Object.entries(item).map(([k, v]) => [k, v ?? "-"] as [string, string | number]),
              ctx.out.style,
            ),
          ),
          res.items.length > 0 ? "" : "No observations.",
          res.nextCursor ? `Continue with --cursor ${res.nextCursor}` : "",
        ]
          .filter(Boolean)
          .join("\n\n"),
      );
    },
  },
  {
    path: "analytics workspace",
    summary: "Workspace views, readers, top pages, the team and comments (admins).",
    ops: ["getWorkspaceAnalytics"],
    args: [],
    flags: [
      wsFlag,
      {
        name: "days",
        type: "number",
        value: "<7|30|90>",
        description: "Period in days. Default 30.",
      },
      {
        name: "folder",
        type: "string",
        value: "<id>",
        description: "Only pages in this folder or drive.",
      },
    ],
    examples: [
      "agenticpages analytics workspace",
      "agenticpages analytics workspace --days 7 --json",
    ],
    async run(ctx) {
      const days = ctx.num("days");
      if (days !== undefined && ![7, 30, 90].includes(days)) {
        throw new UsageError("--days must be 7, 30 or 90");
      }
      const res = await ctx.api.request<{
        days: number;
        totals: Record<string, number>;
        topPages: {
          page: { name: string };
          views: number;
          visitors: number;
          comments: number;
        }[];
        people: {
          email: string;
          name: string | null;
          pages: number;
          views: number;
          comments: number;
        }[];
        readerMix: { team: number; guests: number; anonymous: number };
      }>("GET", `/api/workspaces/${ws(ctx)}/analytics`, {
        query: { days: days === undefined ? undefined : String(days), folder: ctx.str("folder") },
      });
      ctx.out.data(res, () =>
        [
          details(
            Object.entries(res.totals).map(([k, v]) => [k, v] as [string, number]),
            ctx.out.style,
          ),
          ctx.out.style.dim(
            `Readers: ${res.readerMix.team} team, ${res.readerMix.guests} guests, ${res.readerMix.anonymous} anonymous (last ${res.days} days)`,
          ),
          res.topPages.length > 0
            ? `\n${ctx.out.style.bold("Top pages")}\n${table(
                ["PAGE", "VIEWS", "READERS", "COMMENTS"],
                res.topPages.map((p) => [
                  p.page.name,
                  String(p.views),
                  String(p.visitors),
                  String(p.comments),
                ]),
                ctx.out.style,
              )}`
            : "",
          res.people.length > 0
            ? `\n${ctx.out.style.bold("Team")}\n${table(
                ["MEMBER", "PAGES", "VIEWS", "COMMENTS"],
                res.people.map((p) => [
                  p.name ?? p.email,
                  String(p.pages),
                  String(p.views),
                  String(p.comments),
                ]),
                ctx.out.style,
              )}`
            : "",
        ]
          .filter(Boolean)
          .join("\n"),
      );
    },
  },
  {
    path: "sites stats",
    summary: "A page's views, readers and comments (people who can edit it).",
    ops: ["getPageStats"],
    args: [siteArg],
    flags: [
      {
        name: "days",
        type: "number",
        value: "<7|30|90>",
        description: "Traffic period in days. Default 30.",
      },
      {
        name: "section",
        type: "string",
        value: "<traffic|readers>",
        description: "Show just traffic or recent readers. Default both.",
      },
      {
        name: "cursor",
        type: "string",
        value: "<cursor>",
        description: "Next page token from --section readers --json.",
      },
      {
        name: "limit",
        type: "number",
        value: "<n>",
        description: "Readers per page, 1 to 25. Default 25.",
      },
    ],
    examples: [
      "agenticpages sites stats q3-review",
      "agenticpages sites stats q3-review --section traffic --days 7 --json",
      "agenticpages sites stats q3-review --section readers --limit 10 --json",
    ],
    async run(ctx) {
      const days = ctx.num("days");
      const section = ctx.str("section");
      const cursor = ctx.str("cursor");
      const limit = ctx.num("limit");
      if (days !== undefined && ![7, 30, 90].includes(days)) {
        throw new UsageError("--days must be 7, 30 or 90");
      }
      if (section !== undefined && section !== "traffic" && section !== "readers") {
        throw new UsageError("--section must be traffic or readers");
      }
      if (section !== "readers" && (cursor !== undefined || limit !== undefined)) {
        throw new UsageError("Paging requires --section readers");
      }
      if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 25)) {
        throw new UsageError("--limit must be between 1 and 25");
      }
      const id = await resolveSite(ctx.api, ctx.arg("site"));
      const res = await ctx.api.request<{
        totals?: { views: number; visitors: number; comments: number; openComments: number };
        readers?: {
          email: string;
          name: string | null;
          team: boolean;
          views: number;
          lastAt: string;
        }[];
      }>("GET", `/api/sites/${enc(id)}/stats`, { query: { days, section, cursor, limit } });
      ctx.out.data(res, () => {
        const lines = [];
        const t = res.totals;
        if (t) {
          lines.push(
            details(
              [
                ["views", t.views],
                ["readers", t.visitors],
                ["comments", t.comments],
                ["open threads", t.openComments],
              ],
              ctx.out.style,
            ),
          );
        }
        if (res.readers?.length) {
          lines.push(
            table(
              ["READER", "TEAM", "VIEWS", "LAST OPENED"],
              res.readers.map((r) => [
                r.name ?? r.email,
                r.team ? "yes" : "",
                String(r.views),
                when(r.lastAt),
              ]),
              ctx.out.style,
            ),
          );
        } else if (!t) lines.push(none(ctx, "No readers on this page."));
        return lines.join("\n\n");
      });
    },
  },
];
