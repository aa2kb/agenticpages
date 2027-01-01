/**
 * The command table. One entry per CLI command; `path` equals the `cli` string of the API operations it covers.
 * `backend/tests/ops.test.ts` checks that every operation is reachable from here.
 */
import { readFile, stat, writeFile } from "node:fs/promises";
import { basename, resolve } from "node:path";

import { login, logout, skill, status, whoami } from "./account";
import { GLOBAL_FLAGS } from "./args";
import { resolveSite } from "./client";
import { SHELLS, completionScript } from "./completion";
import type { Shell } from "./completion";
import { doctor } from "./doctor";
import {
  IGNORE_FILE,
  MAX_FILES_PER_REQUEST,
  MAX_FILE_BYTES,
  MAX_REQUEST_BYTES,
  walk,
} from "./files";
import { bytes, details, pageLine, table, when } from "./output";
import { dryRun, publish } from "./publish";
import { TEAM_COMMANDS } from "./teams";
import { CliError, UsageError } from "./types";
import type { ArgSpec, Command, Ctx, FlagSpec } from "./types";

// ---------- shared pieces ----------

const siteArg: ArgSpec = {
  name: "site",
  required: true,
  description: "Site id (st_...) or its address, e.g. my-site.",
};
const versionArg: ArgSpec = { name: "version", required: true, description: "Version number." };
const pageFlags: FlagSpec[] = [
  { name: "page", type: "number", value: "<n>", description: "Page number. Default 1." },
  {
    name: "limit",
    type: "number",
    value: "<n>",
    description: "Rows per page, 1 to 100. Default 20.",
  },
];

type Page = { total: number; page: number; limit: number; pages: number };
type Site = {
  role?: string;
  headerEnabled: boolean;
  commentsEnabled: boolean;
  workspaceSiteUrl?: string | null;
  workspaceSiteReady?: boolean;
  subdomainChangeAllowedAt?: string | null;
  activeDomainUrl?: string | null;
  hasHomePage?: boolean;
  id: string;
  name: string;
  description: string | null;
  subdomain: string;
  host: string;
  url: string;
  viewerUrl: string;
  accessLevel: string;
  activeVersion: number | null;
  analyticsEnabled: boolean;
  sandbox: boolean;
  kind: string;
  source: string | null;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
};
const KINDS = ["page", "presentation", "website", "app"];
const LEVELS = ["private", "workspace", "domain", "gated", "public"];
const kindFlag: FlagSpec = {
  name: "kind",
  type: "string",
  value: "<kind>",
  description: "page, presentation, website or app.",
};
const sourceFlag: FlagSpec = {
  name: "source",
  type: "string",
  value: "<tool>",
  description: "Where it was made, e.g. claude, chatgpt, html.",
};
function checkKind(ctx: Ctx): string | undefined {
  const k = ctx.str("kind");
  if (k !== undefined && !KINDS.includes(k)) {
    throw new UsageError(`--kind must be ${KINDS.join(", ")} (got "${k}")`);
  }
  return k;
}
type Version = {
  id: string;
  version: number;
  defaultPage: string | null;
  fileCount: number;
  totalSize: number;
  active: boolean;
  createdAt: string;
};
type Domain = {
  id: string;
  hostname: string;
  type: string;
  dnsStatus: string;
  approvalStatus: string;
  sslStatus: string | null;
  dnsRecords: { type: string; name: string; value: string }[];
  verificationErrors: string[];
  createdAt: string;
};
type Key = {
  id: string;
  name: string;
  prefix: string;
  kind: string;
  appName: string | null;
  lastUsedAt: string | null;
  createdAt: string;
};

const sid = (ctx: Ctx) => resolveSite(ctx.api, ctx.arg("site"));
const enc = encodeURIComponent;

function intArg(ctx: Ctx, name: string): number {
  const raw = ctx.arg(name);
  if (!/^\d+$/.test(raw)) throw new UsageError(`<${name}> must be a whole number (got "${raw}")`);
  return Number(raw);
}

const paging = (ctx: Ctx) => ({ page: ctx.num("page"), limit: ctx.num("limit") });
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

const siteBlock = (s: Site, ctx: Ctx) =>
  details(
    [
      ["id", s.id],
      ["name", s.name],
      ["type", s.kind],
      ["open", s.activeDomainUrl ?? s.viewerUrl],
      ["url", s.url],
      ["access", s.accessLevel],
      ...(s.workspaceSiteUrl
        ? ([
            [s.workspaceSiteReady ? "workspace address" : "address preview", s.workspaceSiteUrl],
            ["next rename", s.subdomainChangeAllowedAt ?? "now"],
          ] as [string, string][])
        : []),
      ...(s.hasHomePage === false && s.activeDomainUrl
        ? ([["home page", "Missing. Set a default page or publish index.html."]] as [
            string,
            string,
          ][])
        : []),
      ...(s.archivedAt ? ([["archived", when(s.archivedAt)]] as [string, string][]) : []),
      ["live version", s.activeVersion === null ? "none" : s.activeVersion],
      ["your role", s.role ?? "-"],
      ["page header", s.headerEnabled ? "on" : "off"],
      ["description", s.description ?? "-"],
      ["analytics", s.analyticsEnabled ? "on" : "off"],
      ["sandbox", s.sandbox ? "on" : "off"],
      ["created", when(s.createdAt)],
      ["updated", when(s.updatedAt)],
    ],
    ctx.out.style,
  );

const sitesTable = (sites: Site[], ctx: Ctx) =>
  sites.length === 0
    ? ctx.out.style.dim(
        "No sites yet. Make one with `agenticpages publish <dir>` or `agenticpages sites create`.",
      )
    : table(
        ["ID", "NAME", "URL", "ACCESS", "LIVE"],
        sites.map((s) => [
          s.id,
          s.name,
          s.url,
          s.accessLevel,
          s.activeVersion === null ? "-" : `v${s.activeVersion}`,
        ]),
        ctx.out.style,
      );

const versionsTable = (versions: Version[], ctx: Ctx) =>
  table(
    ["VERSION", "LIVE", "FILES", "SIZE", "DEFAULT PAGE", "CREATED"],
    versions.map((v) => [
      String(v.version),
      v.active ? "yes" : "",
      String(v.fileCount),
      bytes(v.totalSize),
      v.defaultPage ?? "-",
      when(v.createdAt),
    ]),
    ctx.out.style,
  );

const domainBlock = (d: Domain, ctx: Ctx) => {
  // Only a request left from the old approval step (never served; remove it and add it again) shows this line.
  const old: [string, string][] =
    d.approvalStatus === "approved"
      ? []
      : [["approval", `${d.approvalStatus} (not served; remove and add it again)`]];
  const lines = [
    details(
      [
        ["id", d.id],
        ["hostname", d.hostname],
        ["type", d.type],
        ["dns", d.dnsStatus],
        ...old,
        ["ssl", d.sslStatus ?? "-"],
      ],
      ctx.out.style,
    ),
  ];
  if (d.dnsRecords.length > 0) {
    lines.push(
      `${ctx.out.style.dim("DNS records to add:")}\n${d.dnsRecords.map((r) => `  ${r.type.padEnd(5)} ${r.name} -> ${r.value}`).join("\n")}`,
    );
  }
  if (d.verificationErrors.length > 0) {
    lines.push(ctx.out.style.yellow(d.verificationErrors.map((e) => `  ! ${e}`).join("\n")));
  }
  return lines.join("\n");
};

const keysTable = (keys: Key[], ctx: Ctx) =>
  keys.length === 0
    ? ctx.out.style.dim("None.")
    : table(
        ["ID", "NAME", "KEY", "KIND", "LAST USED", "CREATED"],
        keys.map((k) => [
          k.id,
          k.appName ? `${k.name} (${k.appName})` : k.name,
          `${k.prefix}...`,
          k.kind,
          when(k.lastUsedAt),
          when(k.createdAt),
        ]),
        ctx.out.style,
      );

const listOrEmpty = (rows: unknown[], body: () => string, empty: string, ctx: Ctx, page?: Page) =>
  [rows.length > 0 ? body() : ctx.out.style.dim(empty), page ? pageLine(page, ctx.out.style) : ""]
    .filter(Boolean)
    .join("\n");

// ---------- files upload ----------

type Upload = { name: string; abs: string; size: number };

async function collectUploads(
  ctx: Ctx,
  paths: string[],
  prefix: string | undefined,
): Promise<Upload[]> {
  const out: Upload[] = [];
  for (const p of paths) {
    const abs = resolve(ctx.io.cwd, p);
    const info = await stat(abs).catch(() => null);
    if (!info) throw new UsageError(`${p} does not exist`);
    if (info.isDirectory()) {
      const { files } = await walk(abs);
      for (const f of files) {
        out.push({
          name: ctx.bool("keep-folders") ? basename(abs) + "/" + f.path : f.path,
          abs: f.abs,
          size: f.size,
        });
      }
    } else out.push({ name: basename(abs), abs, size: info.size });
  }
  const seen = new Set<string>();
  for (const u of out) {
    if (prefix) u.name = `${prefix.replaceAll(/^\/+|\/+$/g, "")}/${u.name}`;
    if (seen.has(u.name)) {
      throw new UsageError(
        `Two files would be stored as ${u.name}`,
        "Pass folders, or use --prefix, to keep paths apart.",
      );
    }
    seen.add(u.name);
    if (u.size > MAX_FILE_BYTES) {
      throw new CliError(`${u.name} is larger than ${MAX_FILE_BYTES / 1024 / 1024} MB`, {
        code: "file_too_large",
        status: 413,
      });
    }
  }
  if (out.length === 0) throw new UsageError("There are no files to upload");
  return out;
}

/** Splits uploads into requests under the server's per-request limits. A lone .zip goes alone (the server unpacks it). */
export function batchUploads<T extends { name: string; size: number }>(uploads: T[]): T[][] {
  if (uploads.length === 1 && /\.zip$/i.test(uploads[0]!.name)) return [uploads];
  const batches: T[][] = [];
  let current: T[] = [];
  let size = 0;
  for (const u of uploads) {
    if (
      current.length > 0 &&
      (current.length >= MAX_FILES_PER_REQUEST || size + u.size > MAX_REQUEST_BYTES - 1024 * 1024)
    ) {
      batches.push(current);
      current = [];
      size = 0;
    }
    current.push(u);
    size += u.size;
  }
  if (current.length > 0) batches.push(current);
  return batches;
}

async function uploadFiles(ctx: Ctx): Promise<void> {
  const id = await sid(ctx);
  const version = intArg(ctx, "version");
  const uploads = await collectUploads(ctx, ctx.rest("paths"), ctx.str("prefix"));
  const stored: { path: string; size: number; contentType: string; hash: string }[] = [];
  const skipped: string[] = [];
  let last: Version | null = null;
  for (const batch of batchUploads(uploads)) {
    const form = new FormData();
    for (const u of batch) form.append("files", new Blob([await readFile(u.abs)]), u.name);
    const res = await ctx.api.request<{
      version: Version;
      files: typeof stored;
      skipped: string[];
    }>("POST", `/api/sites/${id}/versions/${version}/upload`, { body: form });
    stored.push(...res.files);
    skipped.push(...res.skipped);
    last = res.version;
  }
  ctx.out.data(
    { version: last, files: stored, skipped },
    () =>
      [
        `Stored ${plural(stored.length, "file")} in version ${version}${skipped.length > 0 ? ` (${skipped.length} hidden skipped)` : ""}.`,
        table(
          ["PATH", "SIZE", "TYPE"],
          stored.map((f) => [f.path, bytes(f.size), f.contentType]),
          ctx.out.style,
        ),
      ].join("\n"),
    () => stored.map((f) => f.path).join("\n"),
  );
}

// ---------- the table ----------

export const COMMANDS: Command[] = [
  // --- account ---
  {
    path: "login",
    summary: "Sign in and save an API key on this machine.",
    ops: ["startDeviceConnect", "pollDeviceConnect", "getMe"],
    args: [],
    flags: [
      {
        name: "key",
        type: "string",
        value: "<key>",
        description: "Save an existing API key (ap_...) instead of starting the browser flow.",
      },
      {
        name: "open",
        type: "boolean",
        negatable: true,
        description:
          "Open the approval page in your browser. On by default; --no-open only prints the link.",
      },
    ],
    examples: [
      "agenticpages login",
      "agenticpages login --no-open",
      "agenticpages login --key ap_xxxxxxxx",
    ],
    run: login,
  },
  {
    path: "logout",
    summary: "Forget the saved API key on this machine.",
    ops: [],
    composite: true,
    args: [],
    flags: [],
    examples: ["agenticpages logout"],
    run: logout,
  },
  {
    path: "whoami",
    summary: "Show the account the CLI is signed in as.",
    ops: ["getMe"],
    args: [],
    flags: [],
    examples: ["agenticpages whoami", "agenticpages whoami --json"],
    run: whoami,
  },
  {
    path: "status",
    summary: "Check that the API is up and whether you are signed in.",
    ops: [],
    composite: true,
    args: [],
    flags: [],
    examples: ["agenticpages status"],
    run: status,
  },
  {
    path: "doctor",
    summary:
      "Check your setup: Node.js version, API address, API key and clock. Exits 1 when a check fails.",
    ops: ["getMe"],
    composite: true,
    args: [],
    flags: [],
    examples: [
      "agenticpages doctor",
      "agenticpages doctor --json",
      "agenticpages doctor --api-url http://localhost:5173",
    ],
    run: doctor,
  },
  {
    path: "completion",
    summary: "Print the shell completion script for bash, zsh or fish.",
    ops: [],
    composite: true,
    args: [{ name: "shell", required: true, description: "bash, zsh or fish." }],
    flags: [],
    examples: [
      'agenticpages completion bash   # add  eval "$(agenticpages completion bash)"  to ~/.bashrc',
      "agenticpages completion zsh    # add  source <(agenticpages completion zsh)  to ~/.zshrc, after compinit",
      "agenticpages completion fish   # add  agenticpages completion fish | source  to ~/.config/fish/config.fish",
    ],
    async run(ctx) {
      const shell = ctx.arg("shell");
      if (!(SHELLS as readonly string[]).includes(shell)) {
        throw new UsageError(`<shell> must be bash, zsh or fish (got "${shell}")`);
      }
      const script = completionScript(shell as Shell, COMMANDS, GLOBAL_FLAGS);
      ctx.out.data(
        { shell, script },
        () => script,
        () => script,
      );
    },
  },
  {
    path: "skill",
    summary: "Print the agent skill (SKILL.md) that teaches an AI agent to use AgenticPages.",
    ops: [],
    composite: true,
    args: [],
    flags: [],
    examples: ["agenticpages skill", "agenticpages skill > SKILL.md"],
    run: skill,
  },

  // --- sites ---
  {
    path: "sites create",
    summary: "Create an empty site. `publish` creates one for you when you leave out --site.",
    ops: ["createSite"],
    args: [
      {
        name: "name",
        description: "Display name. The address is made from it unless you pass --subdomain.",
      },
    ],
    flags: [
      {
        name: "subdomain",
        type: "string",
        value: "<label>",
        description: "Address label: 3 to 63 letters, numbers or hyphens.",
      },
      {
        name: "description",
        type: "string",
        value: "<text>",
        description: "Short description (up to 500 characters).",
      },
      {
        name: "analytics",
        type: "boolean",
        negatable: true,
        description: "Count visitors. On by default.",
      },
      {
        name: "workspace",
        type: "string",
        value: "<id>",
        description: "Workspace id. Default: your current workspace.",
      },
      {
        name: "folder",
        type: "string",
        value: "<id>",
        description: "Destination folder or drive. Defaults to your Personal Drive.",
      },
      kindFlag,
      sourceFlag,
      {
        name: "access",
        type: "string",
        value: "<level>",
        description: "private (default), workspace, domain, gated or public.",
      },
    ],
    examples: [
      'agenticpages sites create my-portfolio --description "My work"',
      "agenticpages sites create q3-review --kind presentation --source claude --access workspace",
    ],
    async run(ctx) {
      const access = ctx.str("access");
      if (access !== undefined && !LEVELS.includes(access)) {
        throw new UsageError(`--access must be ${LEVELS.join(", ")} (got "${access}")`);
      }
      const res = await ctx.api.request<{ site: Site }>("POST", "/api/sites", {
        json: {
          name: ctx.optArg("name"),
          subdomain: ctx.str("subdomain"),
          description: ctx.str("description"),
          analyticsEnabled: ctx.bool("analytics"),
          workspaceId: ctx.str("workspace"),
          folderId: ctx.str("folder"),
          kind: checkKind(ctx),
          source: ctx.str("source"),
          accessLevel: access,
        },
      });
      ctx.out.data(
        res,
        () => `Created ${res.site.name}\n\n${siteBlock(res.site, ctx)}`,
        () => res.site.id,
      );
    },
  },
  {
    path: "sites list",
    summary: "List your sites.",
    ops: ["listSites"],
    args: [],
    flags: [
      ...pageFlags,
      { name: "all", type: "boolean", description: "Admins only: every user's sites." },
      {
        name: "workspace",
        type: "string",
        value: "<id>",
        description: "Only sites in this workspace.",
      },
    ],
    examples: [
      "agenticpages sites list",
      "agenticpages sites list --page 2 --limit 50 --json",
      "agenticpages sites list --quiet   # one site id per line",
    ],
    async run(ctx) {
      const res = await ctx.api.request<{ sites: Site[]; page: Page }>("GET", "/api/sites", {
        query: {
          ...paging(ctx),
          all: ctx.bool("all") ? "true" : undefined,
          workspace: ctx.str("workspace"),
        },
      });
      ctx.out.data(
        res,
        () =>
          [sitesTable(res.sites, ctx), pageLine(res.page, ctx.out.style)]
            .filter(Boolean)
            .join("\n"),
        () => res.sites.map((s) => s.id).join("\n"),
      );
    },
  },
  {
    path: "sites get",
    summary: "Show one site.",
    ops: ["getSite"],
    args: [siteArg],
    flags: [],
    examples: [
      "agenticpages sites get my-portfolio",
      "agenticpages sites get st_a1b2c3d4e5f6g7h8 --json",
    ],
    async run(ctx) {
      const res = await ctx.api.request<{ site: Site }>("GET", `/api/sites/${await sid(ctx)}`);
      ctx.out.data(
        res,
        () => siteBlock(res.site, ctx),
        () => res.site.activeDomainUrl ?? res.site.url,
      );
    },
  },
  {
    path: "sites update",
    summary: "Rename a site or change its settings.",
    ops: ["updateSite"],
    args: [siteArg],
    flags: [
      { name: "name", type: "string", value: "<text>", description: "New display name." },
      {
        name: "subdomain",
        type: "string",
        value: "<label>",
        description:
          "Change the workspace-local label once every five minutes. The public site ID stays the same.",
      },
      { name: "description", type: "string", value: "<text>", description: "New description." },
      { name: "clear-description", type: "boolean", description: "Remove the description." },
      {
        name: "header",
        type: "boolean",
        negatable: true,
        description: "Show the workspace header in this page viewer.",
      },
      { name: "analytics", type: "boolean", negatable: true, description: "Count visitors." },
      {
        name: "sandbox",
        type: "boolean",
        negatable: true,
        description: "Serve pages with a sandboxed Content-Security-Policy.",
      },
      kindFlag,
      sourceFlag,
      {
        name: "folder",
        type: "string",
        value: "<id>",
        description: 'Move your site into a folder or drive. Use "" for your Personal Drive.',
      },
    ],
    examples: [
      'agenticpages sites update my-portfolio --name "New name" --no-analytics',
      "agenticpages sites update my-portfolio --folder fd_a1b2c3d4e5f6g7h8 --kind presentation",
    ],
    async run(ctx) {
      if (ctx.has("description") && ctx.bool("clear-description")) {
        throw new UsageError("Use either --description or --clear-description");
      }
      const folder = ctx.str("folder");
      const json = {
        siteSubdomain: ctx.str("subdomain"),
        headerEnabled: ctx.bool("header"),
        name: ctx.str("name"),
        description: ctx.bool("clear-description") ? null : ctx.str("description"),
        analyticsEnabled: ctx.bool("analytics"),
        sandbox: ctx.bool("sandbox"),
        kind: checkKind(ctx),
        source: ctx.str("source"),
        folderId: folder === undefined ? undefined : folder.trim() === "" ? null : folder,
      };
      if (Object.values(json).every((v) => v === undefined)) {
        throw new UsageError(
          "Nothing to change",
          "Pass --name, --subdomain, --description, --clear-description, --header, --analytics, --sandbox, --kind, --source or --folder.",
        );
      }
      const res = await ctx.api.request<{ site: Site }>("PATCH", `/api/sites/${await sid(ctx)}`, {
        json,
      });
      ctx.out.data(res, () => `Updated.\n\n${siteBlock(res.site, ctx)}`);
    },
  },
  {
    path: "sites delete",
    summary: "Delete a site. It stops being served and its address stays reserved.",
    ops: ["deleteSite"],
    args: [siteArg],
    flags: [],
    examples: [
      "agenticpages sites delete my-portfolio",
      "agenticpages sites delete my-portfolio --yes",
    ],
    async run(ctx) {
      const id = await sid(ctx);
      await ctx.confirm(`Delete site ${ctx.arg("site")}? It stops being served.`);
      const res = await ctx.api.request("DELETE", `/api/sites/${id}`);
      ctx.out.data(res, () => `Deleted ${ctx.arg("site")}.`);
    },
  },
  {
    path: "sites links",
    summary: "List site links with owners and viewer counts.",
    ops: ["listSiteLinks"],
    args: [],
    flags: pageFlags,
    examples: ["agenticpages sites links", "agenticpages sites links --limit 100 --json"],
    async run(ctx) {
      const res = await ctx.api.request<{
        links: {
          name: string;
          url: string;
          accessLevel: string;
          ownerEmail: string;
          viewerCount: number;
        }[];
        page: Page;
      }>("GET", "/api/sites/links", { query: paging(ctx) });
      ctx.out.data(
        res,
        () =>
          listOrEmpty(
            res.links,
            () =>
              table(
                ["NAME", "URL", "ACCESS", "OWNER", "VIEWERS"],
                res.links.map((l) => [
                  l.name,
                  l.url,
                  l.accessLevel,
                  l.ownerEmail,
                  String(l.viewerCount),
                ]),
                ctx.out.style,
              ),
            "No sites.",
            ctx,
            res.page,
          ),
        () => res.links.map((l) => l.url).join("\n"),
      );
    },
  },
  {
    path: "sites access",
    summary: "Choose who can open a page: private, workspace, domain, gated or public.",
    ops: ["setSiteAccess"],
    args: [
      siteArg,
      {
        name: "level",
        required: false,
        description:
          "private (invited people and folder members), workspace (every member), domain (everyone at the work domain), gated (anyone who verifies an email) or public (anyone with the link).",
      },
    ],
    flags: [
      {
        name: "comments",
        type: "boolean",
        negatable: true,
        description:
          "Allow comments on this page. Use --no-comments to turn them off without changing access.",
      },
      {
        name: "audience-role",
        type: "string",
        value: "<view|comment>",
        description: "What that audience may do. Default: unchanged.",
      },
      {
        name: "comment-visibility",
        type: "string",
        value: "<all|own|workspace>",
        description: "Who sees comments on this page; workspace follows the workspace setting.",
      },
    ],
    examples: [
      "agenticpages sites access my-portfolio --no-comments",
      "agenticpages sites access my-portfolio workspace --audience-role comment",
      "agenticpages sites access my-portfolio public --comment-visibility own",
    ],
    async run(ctx) {
      const level = ctx.optArg("level");
      if (level !== undefined && !LEVELS.includes(level)) {
        throw new UsageError(`<level> must be ${LEVELS.join(", ")} (got "${level}")`);
      }
      const role = ctx.str("audience-role");
      if (role !== undefined && role !== "view" && role !== "comment") {
        throw new UsageError(`--audience-role must be view or comment (got "${role}")`);
      }
      const vis = ctx.str("comment-visibility");
      if (vis !== undefined && !["all", "own", "workspace"].includes(vis)) {
        throw new UsageError(`--comment-visibility must be all, own or workspace (got "${vis}")`);
      }
      const commentsEnabled = ctx.bool("comments");
      if ([level, commentsEnabled, vis, role].every((v) => v === undefined)) {
        throw new UsageError("Choose an access or comment setting");
      }
      const json = {
        accessLevel: level,
        commentsEnabled,
        audienceRole: role,
        commentVisibility: vis === undefined ? undefined : vis === "workspace" ? null : vis,
      };
      const res = await ctx.api.request<{ site: Site }>(
        "PATCH",
        `/api/sites/${await sid(ctx)}/access`,
        { json },
      );
      ctx.out.data(
        res,
        () =>
          `${res.site.name} is now ${res.site.accessLevel}. Comments: ${res.site.commentsEnabled ? "on" : "off"}.`,
      );
    },
  },
  {
    path: "sites archive",
    summary: "Archive a page. Its link stops working until you restore it.",
    ops: ["archiveSite"],
    args: [siteArg],
    flags: [],
    examples: ["agenticpages sites archive my-portfolio"],
    async run(ctx) {
      const res = await ctx.api.request<{ site: Site }>(
        "POST",
        `/api/sites/${await sid(ctx)}/archive`,
      );
      ctx.out.data(
        res,
        () =>
          `Archived ${res.site.name}. \`agenticpages sites restore ${res.site.subdomain}\` brings it back.`,
      );
    },
  },
  {
    path: "sites restore",
    summary: "Restore an archived page, with the same link.",
    ops: ["restoreSite"],
    args: [siteArg],
    flags: [],
    examples: ["agenticpages sites restore my-portfolio"],
    async run(ctx) {
      const res = await ctx.api.request<{ site: Site }>(
        "POST",
        `/api/sites/${await sid(ctx)}/restore`,
      );
      ctx.out.data(res, () => `Restored ${res.site.name}: ${res.site.viewerUrl}`);
    },
  },

  // --- shares and viewers ---
  {
    path: "shares list",
    summary: "List the people a page is shared with and their roles.",
    ops: ["listShares"],
    args: [siteArg],
    flags: [],
    examples: ["agenticpages shares list my-portfolio"],
    async run(ctx) {
      const res = await ctx.api.request<{
        shares: { id: string; email: string; role: string; createdAt: string }[];
      }>("GET", `/api/sites/${await sid(ctx)}/shares`);
      ctx.out.data(
        res,
        () =>
          listOrEmpty(
            res.shares,
            () =>
              table(
                ["ID", "EMAIL", "ROLE", "ADDED"],
                res.shares.map((s) => [s.id, s.email, s.role, when(s.createdAt)]),
                ctx.out.style,
              ),
            "Not shared with anyone.",
            ctx,
          ),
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
      const res = await ctx.api.request<{
        results: { email: string; status: string; reason: string | null }[];
      }>("POST", `/api/sites/${await sid(ctx)}/shares/send`, { json: { emails, role } });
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
      const res = await ctx.api.request<{
        delivery: string;
        share: { id: string; email: string; role: string };
      }>("POST", `/api/sites/${await sid(ctx)}/shares`, {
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
    flags: [],
    examples: ["agenticpages shares role my-portfolio sh_a1b2c3d4e5f6g7h8 view"],
    async run(ctx) {
      const role = ctx.arg("role");
      if (role !== "view" && role !== "comment") {
        throw new UsageError(`<role> must be view or comment (got "${role}")`);
      }
      const res = await ctx.api.request<{ share: { email: string; role: string } }>(
        "PATCH",
        `/api/sites/${await sid(ctx)}/shares/${enc(ctx.arg("share"))}`,
        { json: { role } },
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
    flags: [],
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
      );
      ctx.out.data(res, () => "Removed. The site's viewers were signed out.");
    },
  },
  {
    path: "viewers list",
    summary: "List the people who opened your sites.",
    ops: ["listViewers"],
    args: [],
    flags: pageFlags,
    examples: ["agenticpages viewers list", "agenticpages viewers list --page 1 --limit 20 --json"],
    async run(ctx) {
      const res = await ctx.api.request<{
        viewers: {
          email: string;
          siteCount: number;
          lastSite: { host: string };
          lastVerifiedAt: string;
        }[];
        page: Page;
      }>("GET", "/api/viewers", { query: paging(ctx) });
      ctx.out.data(
        res,
        () =>
          listOrEmpty(
            res.viewers,
            () =>
              table(
                ["EMAIL", "SITES", "LAST SITE", "LAST SEEN"],
                res.viewers.map((v) => [
                  v.email,
                  String(v.siteCount),
                  v.lastSite.host,
                  when(v.lastVerifiedAt),
                ]),
                ctx.out.style,
              ),
            "No viewers yet.",
            ctx,
            res.page,
          ),
        () => res.viewers.map((v) => v.email).join("\n"),
      );
    },
  },

  // --- versions ---
  {
    path: "versions create",
    summary: "Start a new version. It is not live until you activate it.",
    ops: ["createVersion"],
    args: [siteArg],
    flags: [
      {
        name: "base-version",
        type: "number",
        value: "<n>",
        description: "Copy this live version or fail if it changed.",
      },
      {
        name: "empty",
        type: "boolean",
        description: "Start with no files instead of a copy of the newest version.",
      },
    ],
    examples: [
      "agenticpages versions create my-portfolio",
      "agenticpages versions create my-portfolio --empty",
    ],
    async run(ctx) {
      const res = await ctx.api.request<{ version: Version }>(
        "POST",
        `/api/sites/${await sid(ctx)}/versions`,
        {
          query: {
            baseVersion: ctx.num("base-version"),
            empty: ctx.bool("empty") ? "true" : undefined,
          },
        },
      );
      ctx.out.data(
        res,
        () =>
          `Created version ${res.version.version} with ${plural(res.version.fileCount, "file")}. It is not live yet.`,
        () => String(res.version.version),
      );
    },
  },
  {
    path: "versions list",
    summary: "List a site's versions, newest first.",
    ops: ["listVersions"],
    args: [siteArg],
    flags: [],
    examples: ["agenticpages versions list my-portfolio"],
    async run(ctx) {
      const res = await ctx.api.request<{ versions: Version[]; activeVersion: number | null }>(
        "GET",
        `/api/sites/${await sid(ctx)}/versions`,
      );
      ctx.out.data(
        res,
        () => versionsTable(res.versions, ctx),
        () => res.versions.map((v) => String(v.version)).join("\n"),
      );
    },
  },
  {
    path: "versions activate",
    summary: "Make a version live. Activating an older one is a rollback.",
    ops: ["setActiveVersion"],
    args: [siteArg, versionArg],
    flags: [
      {
        name: "expected-active",
        type: "number",
        value: "<n>",
        description: "Fail if the live version changed.",
      },
    ],
    examples: ["agenticpages versions activate my-portfolio 3"],
    async run(ctx) {
      const res = await ctx.api.request<{ activeVersion: number }>(
        "PUT",
        `/api/sites/${await sid(ctx)}/active-version`,
        { json: { version: intArg(ctx, "version"), expectedActive: ctx.num("expected-active") } },
      );
      ctx.out.data(res, () => `Version ${res.activeVersion} is live.`);
    },
  },
  {
    path: "versions rollback",
    summary:
      "Go back to the published version before the live one (never the empty placeholder, version 0).",
    ops: ["listVersions", "setActiveVersion"],
    composite: true,
    args: [siteArg],
    flags: [],
    examples: ["agenticpages versions rollback my-portfolio"],
    async run(ctx) {
      const id = await sid(ctx);
      const list = await ctx.api.request<{ versions: Version[]; activeVersion: number | null }>(
        "GET",
        `/api/sites/${id}/versions`,
      );
      const live = list.activeVersion;
      const earlier =
        live === null
          ? undefined
          : list.versions
              .filter((v) => v.version > 0 && v.version < live)
              .sort((a, b) => b.version - a.version)[0];
      if (live === null || !earlier) {
        throw new CliError("There is no earlier version to go back to", {
          code: "no_earlier_version",
        });
      }
      const res = await ctx.api.request<{ activeVersion: number }>(
        "PUT",
        `/api/sites/${id}/active-version`,
        { json: { version: earlier.version } },
      );
      ctx.out.data(
        { ...res, previous: live },
        () => `Rolled back from version ${live} to version ${res.activeVersion}.`,
        () => String(res.activeVersion),
      );
    },
  },
  {
    path: "versions default-page",
    summary: "Choose the file shown at the site's root.",
    ops: ["setDefaultPage"],
    args: [
      siteArg,
      versionArg,
      {
        name: "file",
        required: true,
        description: "Path of a file in that version, e.g. index.html.",
      },
    ],
    flags: [],
    examples: ["agenticpages versions default-page my-portfolio 3 about.html"],
    async run(ctx) {
      const res = await ctx.api.request<{ version: Version }>(
        "PUT",
        `/api/sites/${await sid(ctx)}/versions/${intArg(ctx, "version")}/default-page`,
        { json: { defaultPage: ctx.arg("file") } },
      );
      ctx.out.data(
        res,
        () => `Version ${res.version.version} now opens ${res.version.defaultPage}.`,
      );
    },
  },

  // --- files ---
  {
    path: "files upload",
    summary: "Upload files, folders or one .zip into a version.",
    ops: ["uploadFiles"],
    args: [
      siteArg,
      versionArg,
      {
        name: "paths",
        required: true,
        variadic: true,
        description: "Files, folders or a single .zip.",
      },
    ],
    flags: [
      {
        name: "keep-folders",
        type: "boolean",
        description: "Include each selected directory name in the uploaded path.",
      },
      {
        name: "prefix",
        type: "string",
        value: "<folder>",
        description: "Store everything under this folder in the site.",
      },
    ],
    examples: [
      "agenticpages files upload my-portfolio 3 ./index.html ./style.css",
      "agenticpages files upload my-portfolio 3 ./site.zip",
      "agenticpages files upload my-portfolio 3 ./img --prefix assets",
    ],
    run: uploadFiles,
  },
  {
    path: "files list",
    summary: "List a version’s files with creation and content modification times in UTC.",
    ops: ["listFiles"],
    args: [siteArg, versionArg],
    flags: pageFlags,
    examples: ["agenticpages files list my-portfolio 3"],
    async run(ctx) {
      const res = await ctx.api.request<{
        version: Version;
        files: {
          path: string;
          size: number;
          contentType: string;
          createdAt: string;
          modifiedAt: string;
        }[];
      }>("GET", `/api/sites/${await sid(ctx)}/versions/${intArg(ctx, "version")}/files`, {
        query: paging(ctx),
      });
      ctx.out.data(
        res,
        () =>
          listOrEmpty(
            res.files,
            () =>
              table(
                ["PATH", "SIZE", "CREATED", "MODIFIED"],
                res.files.map((f) => [
                  f.path,
                  bytes(f.size),
                  f.createdAt,
                  f.modifiedAt ?? f.createdAt,
                ]),
                ctx.out.style,
              ),
            "No files in this version.",
            ctx,
          ),
        () => res.files.map((f) => f.path).join("\n"),
      );
    },
  },
  {
    path: "files preview",
    summary: "Save a file from a specific version for local preview. Requires edit access.",
    ops: ["previewFile"],
    args: [
      siteArg,
      versionArg,
      { name: "path", required: true, description: "Complete file path in the version." },
    ],
    flags: [
      {
        name: "output",
        type: "string",
        value: "<file>",
        description: "Required local filename. Existing files are never replaced.",
      },
    ],
    examples: ["agenticpages files preview my-portfolio 3 assets/style.css --output style.css"],
    async run(ctx) {
      const output = ctx.str("output");
      if (!output) throw new UsageError("Choose a new local file with --output.");
      const path = ctx.arg("path");
      const data = await ctx.api.request<Uint8Array>(
        "GET",
        `/api/sites/${await sid(ctx)}/versions/${intArg(ctx, "version")}/files/preview`,
        { binary: true, query: { path } },
      );
      await writeFile(resolve(ctx.io.cwd, output), data, { flag: "wx", mode: 0o600 });
      ctx.out.data(
        { path, output, size: data.length },
        () => `Saved ${bytes(data.length)} to ${output}`,
        () => output,
      );
    },
  },
  {
    path: "files transfer",
    summary:
      "Copy or move a file or folder in a draft cloned from the live version. Activate separately.",
    ops: ["transferFiles"],
    args: [
      siteArg,
      versionArg,
      { name: "action", required: true, description: "copy or move." },
      { name: "from", required: true, description: "Source path. End folders with /." },
      {
        name: "to",
        required: true,
        description:
          "Full new path including the name. End folders with /. Existing paths are never replaced.",
      },
    ],
    flags: [],
    examples: [
      "agenticpages files transfer my-portfolio 3 copy index.html backup.html",
      "agenticpages files transfer my-portfolio 3 move docs/ archive/docs/",
    ],
    async run(ctx) {
      const action = ctx.arg("action");
      if (action !== "copy" && action !== "move") throw new UsageError("Use copy or move");
      const json = { action, from: ctx.arg("from"), to: ctx.arg("to") };
      const res = await ctx.api.request<{ version: Version }>(
        "POST",
        `/api/sites/${await sid(ctx)}/versions/${intArg(ctx, "version")}/files/transfer`,
        { json },
      );
      ctx.out.data(
        res,
        () =>
          `${action === "move" ? "Moved" : "Copied"} ${json.from} to ${json.to} in draft ${res.version.version}.`,
      );
    },
  },
  {
    path: "files delete",
    summary: "Delete one file from a version.",
    ops: ["deleteFile"],
    args: [
      siteArg,
      versionArg,
      { name: "path", required: true, description: "Path of the file inside the site." },
    ],
    flags: [],
    examples: [
      "agenticpages files delete my-portfolio 3 old/page.html",
      "agenticpages files delete my-portfolio 3 old/page.html --yes",
    ],
    async run(ctx) {
      const id = await sid(ctx);
      const version = intArg(ctx, "version");
      await ctx.confirm(`Delete ${ctx.arg("path")} from version ${version}?`);
      const res = await ctx.api.request<{ version: Version }>(
        "DELETE",
        `/api/sites/${id}/versions/${version}/files`,
        { json: { path: ctx.arg("path") } },
      );
      ctx.out.data(
        res,
        () =>
          `Deleted ${ctx.arg("path")}. Version ${res.version.version} has ${plural(res.version.fileCount, "file")}.`,
      );
    },
  },
  {
    path: "publish",
    summary: "Publish a folder as a new version and make it live. Creates the site the first time.",
    ops: [
      "createSite",
      "getSite",
      "listSites",
      "createVersion",
      "diffManifest",
      "presignUploads",
      "putFile",
      "setDefaultPage",
      "setActiveVersion",
      "listVersions",
    ],
    args: [{ name: "dir", required: true, description: "Folder to publish (or a single file)." }],
    flags: [
      {
        name: "site",
        type: "string",
        value: "<name|id|address>",
        description:
          "Publish to this site of yours. A name you have no site for yet creates the site at <name>.<domain>. Without --site, a new site is made from the folder name.",
      },
      {
        name: "name",
        type: "string",
        value: "<text>",
        description:
          "Name for the new site. Default: the folder name. If you already have a site with this name, publish updates it.",
      },
      {
        name: "subdomain",
        type: "string",
        value: "<label>",
        description:
          "Address label for a new site made without --site. If one of your sites already has it, publish updates that site.",
      },
      {
        name: "default-page",
        type: "string",
        value: "<file>",
        description:
          "File to show at the site's root. Default: index.html, else the first HTML file.",
      },
      {
        name: "activate",
        type: "boolean",
        negatable: true,
        description: "Make the new version live. On by default; --no-activate leaves it for later.",
      },
      {
        name: "dry-run",
        type: "boolean",
        description:
          "Show what would be uploaded and changed, without changing anything. Works without signing in (local checks only).",
      },
      {
        name: "access",
        type: "string",
        value: "<level>",
        description:
          "Who can open a new site: private (default), workspace, domain, gated or public.",
      },
      {
        name: "folder",
        type: "string",
        value: "<id>",
        description: "Destination for a new site. Defaults to your Personal Drive.",
      },
      {
        name: "workspace",
        type: "string",
        value: "<id>",
        description: "Workspace for a new site. Default: your current workspace.",
      },
      kindFlag,
      {
        name: "source",
        type: "string",
        value: "<tool>",
        description: "Where it was made, e.g. claude, chatgpt. Default cli.",
      },
    ],
    examples: [
      "agenticpages publish ./dist",
      "agenticpages publish ./dist --site my-portfolio",
      "agenticpages publish ./dist --site my-portfolio --dry-run",
      "agenticpages publish ./report.html --name Q4-report",
      "agenticpages publish ./deck --kind presentation --source claude --access workspace",
      "agenticpages publish ./dist --site my-portfolio --no-activate",
      "agenticpages publish ./dist --site my-portfolio --quiet   # prints only the URL",
    ],
    async run(ctx) {
      const { style } = ctx.out;
      if (ctx.bool("dry-run")) {
        const d = await dryRun(ctx);
        const shown = d.paths.filter((p) => p.status !== "unchanged");
        ctx.out.data(
          d,
          () =>
            [
              style.bold("Dry run: nothing was changed."),
              d.site
                ? `Site: ${d.site.name} (${d.site.id}) at ${d.site.url}${d.comparedWith === null ? ", nothing published yet" : `, compared with version ${d.comparedWith}`}`
                : d.createSite
                  ? `Would create the site ${d.createSite.name}${d.createSite.subdomain ? ` at ${d.createSite.subdomain}` : ""}.`
                  : style.dim("Not signed in: the site was not checked."),
              `${plural(d.files, "file")} (${bytes(d.bytes)}): ${d.upload} to upload (${bytes(d.uploadBytes)}), ${d.unchanged} unchanged.`,
              `Default page: ${d.defaultPage ?? style.yellow("none")}. ${d.activate ? "The new version would go live." : "The new version would not go live."}`,
              shown.length > 0
                ? table(
                    ["STATUS", "PATH", "SIZE"],
                    shown.slice(0, 20).map((p) => [p.status, p.path, bytes(p.size)]),
                    style,
                  )
                : "",
              shown.length > 20
                ? style.dim(`... and ${shown.length - 20} more (use --json for the full list).`)
                : "",
              d.ignored.length > 0
                ? style.dim(
                    `${d.ignored.length} left out by ${IGNORE_FILE}: ${d.ignored.slice(0, 5).join(", ")}${d.ignored.length > 5 ? ", ..." : ""}`,
                  )
                : "",
              d.skipped
                ? style.dim(`${d.skipped} hidden entr${d.skipped === 1 ? "y" : "ies"} skipped.`)
                : "",
            ]
              .filter(Boolean)
              .join("\n"),
          () => shown.map((p) => p.path).join("\n"),
        );
        return;
      }
      const r = await publish(ctx);
      ctx.out.data(
        r,
        () =>
          [
            `Published ${plural(r.files, "file")} (${bytes(r.bytes)}): ${r.uploaded} uploaded, ${r.reused} already stored.`,
            r.activated
              ? `Version ${r.version.version} is live at ${style.bold(r.url)}`
              : `Version ${r.version.version} is ready but not live. Run \`agenticpages versions activate ${r.site.id} ${r.version.version}\`.`,
            r.version.defaultPage
              ? ""
              : style.yellow(
                  "No default page: add an index.html or run `agenticpages versions default-page`.",
                ),
            r.ignored
              ? style.dim(
                  `${r.ignored} entr${r.ignored === 1 ? "y was" : "ies were"} left out by ${IGNORE_FILE}.`,
                )
              : "",
            r.skipped
              ? style.dim(
                  `${r.skipped} hidden or excluded entr${r.skipped === 1 ? "y was" : "ies were"} skipped.`,
                )
              : "",
          ]
            .filter(Boolean)
            .join("\n"),
        () => r.url,
      );
    },
  },

  // --- domains ---
  {
    path: "domains available",
    summary: "List the domains a site name can live under.",
    ops: ["listAvailableDomains"],
    args: [],
    flags: [],
    examples: ["agenticpages domains available"],
    async run(ctx) {
      const res = await ctx.api.request<{ domains: string[] }>(
        "GET",
        "/api/sites/available-domains",
      );
      ctx.out.data(
        res,
        () => res.domains.join("\n"),
        () => res.domains.join("\n"),
      );
    },
  },
  {
    path: "domains reserved",
    summary: "List the names that can't be used for a site.",
    ops: ["listReservedSubdomains"],
    args: [],
    flags: [],
    examples: ["agenticpages domains reserved"],
    async run(ctx) {
      const res = await ctx.api.request<{ reserved: string[]; rules: string }>(
        "GET",
        "/api/sites/reserved-subdomains",
      );
      ctx.out.data(
        res,
        () => `${res.rules}\n\n${res.reserved.join(", ")}`,
        () => res.reserved.join("\n"),
      );
    },
  },
  {
    path: "domains list",
    summary: "List a site's domains.",
    ops: ["listSiteDomains"],
    args: [siteArg],
    flags: [],
    examples: ["agenticpages domains list my-portfolio"],
    async run(ctx) {
      const res = await ctx.api.request<{
        domains: Domain[];
        cnameTarget: string;
        maxDomains: number;
      }>("GET", `/api/sites/${await sid(ctx)}/domains`);
      ctx.out.data(
        res,
        () =>
          [
            res.domains.length > 0
              ? res.domains.map((d) => domainBlock(d, ctx)).join("\n\n")
              : ctx.out.style.dim("No domains yet."),
            ctx.out.style.dim(
              `Point custom domains (CNAME) at ${res.cnameTarget}. Up to ${res.maxDomains} per site.`,
            ),
          ].join("\n\n"),
        () => res.domains.map((d) => d.hostname).join("\n"),
      );
    },
  },
  {
    path: "domains add",
    summary: "Add a domain to a site: a name on our domain, or your own domain.",
    ops: ["addSiteDomain"],
    args: [siteArg],
    flags: [
      {
        name: "name",
        type: "string",
        value: "<label>",
        description: "A name on one of our domains, e.g. docs.",
      },
      {
        name: "domain",
        type: "string",
        value: "<domain>",
        description: "Which of our domains (see `domains available`). Default: the main one.",
      },
      {
        name: "fqdn",
        type: "string",
        value: "<host>",
        description: "Your own domain, e.g. docs.example.com.",
      },
    ],
    examples: [
      "agenticpages domains add my-portfolio --fqdn docs.example.com",
      "agenticpages domains add my-portfolio --name docs",
    ],
    async run(ctx) {
      if (!ctx.has("name") && !ctx.has("fqdn")) {
        throw new UsageError("Pass --name (our domain) or --fqdn (your own domain)");
      }
      if (ctx.has("fqdn") && (ctx.has("name") || ctx.has("domain"))) {
        throw new UsageError("--fqdn can't be combined with --name or --domain");
      }
      const res = await ctx.api.request<{ domain: Domain; cnameTarget: string }>(
        "POST",
        `/api/sites/${await sid(ctx)}/domains`,
        {
          json: { name: ctx.str("name"), domain: ctx.str("domain"), fqdn: ctx.str("fqdn") },
        },
      );
      ctx.out.data(
        res,
        () =>
          `Added ${res.domain.hostname}.\n\n${domainBlock(res.domain, ctx)}\n\n${ctx.out.style.dim(`Custom domains: CNAME to ${res.cnameTarget}, then run \`agenticpages domains verify\`.`)}`,
        () => res.domain.id,
      );
    },
  },
  {
    path: "domains verify",
    summary: "Check a site's domains now.",
    ops: ["verifySiteDomains"],
    args: [siteArg],
    flags: [],
    examples: ["agenticpages domains verify my-portfolio"],
    async run(ctx) {
      const res = await ctx.api.request<{ domains: Domain[] }>(
        "POST",
        `/api/sites/${await sid(ctx)}/domains/verify`,
      );
      ctx.out.data(
        res,
        () =>
          res.domains.length > 0
            ? res.domains.map((d) => domainBlock(d, ctx)).join("\n\n")
            : ctx.out.style.dim("No domains to check."),
        () => res.domains.map((d) => `${d.hostname} ${d.dnsStatus}`).join("\n"),
      );
    },
  },
  {
    path: "domains remove",
    summary: "Remove a domain from a site.",
    ops: ["removeSiteDomain"],
    args: [
      siteArg,
      { name: "domain", required: true, description: "Domain id (dm_...) from `domains list`." },
    ],
    flags: [],
    examples: [
      "agenticpages domains remove my-portfolio dm_a1b2c3d4e5f6g7h8",
      "agenticpages domains remove my-portfolio dm_a1b2c3d4e5f6g7h8 --yes",
    ],
    async run(ctx) {
      const id = await sid(ctx);
      await ctx.confirm(
        `Remove ${ctx.arg("domain")} from ${ctx.arg("site")}? It stops serving the site.`,
      );
      const res = await ctx.api.request(
        "DELETE",
        `/api/sites/${id}/domains/${enc(ctx.arg("domain"))}`,
      );
      ctx.out.data(res, () => "Removed.");
    },
  },

  // --- analytics ---
  {
    path: "analytics weekly",
    summary: "Visitors per week for a site.",
    ops: ["getWeeklyAnalytics"],
    args: [siteArg],
    flags: [
      {
        name: "weeks",
        type: "number",
        value: "<n>",
        description: "How many weeks, 1 to 52. Default 12.",
      },
    ],
    examples: ["agenticpages analytics weekly my-portfolio --weeks 12"],
    async run(ctx) {
      const res = await ctx.api.request<{
        enabled: boolean;
        weeks: {
          weekStart: string;
          visitors: number | null;
          pageviews: number | null;
          sessions: number | null;
        }[];
        summary: { syncedAt: string | null };
      }>("GET", `/api/sites/${await sid(ctx)}/analytics/weekly`, {
        query: { weeks: ctx.num("weeks") },
      });
      ctx.out.data(res, () => {
        if (!res.enabled) {
          return ctx.out.style.dim(
            "Analytics are off for this site. Turn them on with `agenticpages sites update <site> --analytics`.",
          );
        }
        const n = (v: number | null) => (v === null ? "-" : String(v));
        return [
          table(
            ["WEEK", "VISITORS", "PAGEVIEWS", "SESSIONS"],
            res.weeks.map((w) => [w.weekStart, n(w.visitors), n(w.pageviews), n(w.sessions)]),
            ctx.out.style,
          ),
          ctx.out.style.dim(`Updated nightly. Last sync: ${when(res.summary.syncedAt)}.`),
        ].join("\n");
      });
    },
  },

  // --- keys ---
  {
    path: "keys create",
    summary: "Create an API key. The secret is shown once.",
    ops: ["createApiKey"],
    args: [{ name: "name", required: true, description: 'A label, e.g. "my laptop".' }],
    flags: [],
    examples: [
      'agenticpages keys create "my laptop"',
      "agenticpages keys create ci --quiet   # prints only the secret",
    ],
    async run(ctx) {
      const res = await ctx.api.request<{ apiKey: string; key: { id: string } }>(
        "POST",
        "/api/api-keys",
        { json: { name: ctx.arg("name") } },
      );
      ctx.out.data(
        res,
        () => `Created ${res.key.id}. Copy the key now, it is not shown again:\n\n${res.apiKey}`,
        () => res.apiKey,
      );
    },
  },
  {
    path: "keys list",
    summary: "List your API keys.",
    ops: ["listApiKeys"],
    args: [],
    flags: [],
    examples: ["agenticpages keys list"],
    async run(ctx) {
      const res = await ctx.api.request<{ keys: Key[] }>("GET", "/api/api-keys");
      ctx.out.data(
        res,
        () => keysTable(res.keys, ctx),
        () => res.keys.map((k) => k.id).join("\n"),
      );
    },
  },
  {
    path: "keys revoke",
    summary: "Revoke an API key.",
    ops: ["revokeApiKey"],
    args: [{ name: "id", required: true, description: "Key id (ak_...) from `keys list`." }],
    flags: [],
    examples: [
      "agenticpages keys revoke ak_a1b2c3d4e5f6g7h8",
      "agenticpages keys revoke ak_a1b2c3d4e5f6g7h8 --yes",
    ],
    async run(ctx) {
      await ctx.confirm(`Revoke key ${ctx.arg("id")}? Anything using it stops working.`);
      const res = await ctx.api.request("DELETE", `/api/api-keys/${enc(ctx.arg("id"))}`);
      ctx.out.data(res, () => `Revoked ${ctx.arg("id")}.`);
    },
  },

  // --- connect ---
  {
    path: "connect app-info",
    summary: "Look up a registered app by its app id.",
    ops: ["getConnectAppInfo"],
    args: [{ name: "app-id", required: true, description: "App id (app_...)." }],
    flags: [],
    examples: ["agenticpages connect app-info app_example"],
    async run(ctx) {
      const res = await ctx.api.request<{ name: string; appId: string; callbackUrl: string }>(
        "GET",
        "/api/connect/app-info",
        { query: { app_id: ctx.arg("app-id") } },
      );
      ctx.out.data(res, () =>
        details(
          [
            ["name", res.name],
            ["app id", res.appId],
            ["callback", res.callbackUrl],
          ],
          ctx.out.style,
        ),
      );
    },
  },
  {
    path: "connect authorize",
    summary: "Approve an app and get a one-time code (valid 5 minutes).",
    ops: ["authorizeConnect"],
    args: [{ name: "app-id", required: true, description: "App id (app_...)." }],
    flags: [],
    examples: ["agenticpages connect authorize app_example"],
    async run(ctx) {
      const res = await ctx.api.request<{ code: string; callbackUrl: string; redirectUrl: string }>(
        "POST",
        "/api/connect/authorize",
        { json: { appId: ctx.arg("app-id") } },
      );
      ctx.out.data(
        res,
        () =>
          details(
            [
              ["code", res.code],
              ["callback", res.callbackUrl],
              ["redirect", res.redirectUrl],
            ],
            ctx.out.style,
          ),
        () => res.code,
      );
    },
  },
  {
    path: "connect exchange",
    summary: "Trade a one-time code for an API key (called by the app, with its secret).",
    ops: ["exchangeConnectCode"],
    args: [],
    flags: [
      { name: "app-id", type: "string", value: "<app id>", description: "App id (app_...)." },
      {
        name: "app-secret",
        type: "string",
        value: "<secret>",
        description:
          "App secret (aps_...). Prefer AGENTICPAGES_APP_SECRET so it stays out of shell history.",
      },
      {
        name: "code",
        type: "string",
        value: "<code>",
        description: "The one-time code from `connect authorize`.",
      },
    ],
    examples: [
      "agenticpages connect exchange --app-id app_example --app-secret $SECRET --code CODE",
    ],
    async run(ctx) {
      const appId = ctx.str("app-id");
      const code = ctx.str("code");
      const appSecret = ctx.str("app-secret") ?? ctx.io.env.AGENTICPAGES_APP_SECRET;
      if (!appId || !code || !appSecret) {
        throw new UsageError(
          "Pass --app-id, --code and --app-secret (or set AGENTICPAGES_APP_SECRET)",
        );
      }
      const res = await ctx.api.request<{ apiKey: string; user: { id: string; email: string } }>(
        "POST",
        "/api/connect/exchange",
        { json: { appId, appSecret, code } },
      );
      ctx.out.data(
        res,
        () => `Connected ${res.user.email}. API key (shown once):\n\n${res.apiKey}`,
        () => res.apiKey,
      );
    },
  },
  {
    path: "connect list",
    summary: "List the apps and tools connected to your account.",
    ops: ["listConnections"],
    args: [],
    flags: [],
    examples: ["agenticpages connect list"],
    async run(ctx) {
      const res = await ctx.api.request<{ connections: Key[] }>("GET", "/api/connect/connections");
      ctx.out.data(
        res,
        () => keysTable(res.connections, ctx),
        () => res.connections.map((k) => k.id).join("\n"),
      );
    },
  },
  {
    path: "connect remove",
    summary: "Disconnect an app or tool (revokes its key).",
    ops: ["removeConnection"],
    args: [
      { name: "id", required: true, description: "Connection id (ak_...) from `connect list`." },
    ],
    flags: [],
    examples: [
      "agenticpages connect remove ak_a1b2c3d4e5f6g7h8",
      "agenticpages connect remove ak_a1b2c3d4e5f6g7h8 --yes",
    ],
    async run(ctx) {
      await ctx.confirm(`Disconnect ${ctx.arg("id")}? Its key stops working.`);
      const res = await ctx.api.request("DELETE", `/api/connect/connections/${enc(ctx.arg("id"))}`);
      ctx.out.data(res, () => `Disconnected ${ctx.arg("id")}.`);
    },
  },
  {
    path: "connect device show",
    summary: "See who is asking to connect with a device code.",
    ops: ["lookupDeviceConnect"],
    args: [
      { name: "code", required: true, description: "The code the tool shows, e.g. BCDF-GH23." },
    ],
    flags: [],
    examples: ["agenticpages connect device show BCDF-GH23"],
    async run(ctx) {
      const res = await ctx.api.request<{
        clientName: string;
        userCode: string;
        status: string;
        expiresAt: string;
      }>("GET", "/api/connect/device/lookup", { query: { userCode: ctx.arg("code") } });
      ctx.out.data(
        res,
        () =>
          details(
            [
              ["tool", res.clientName],
              ["code", res.userCode],
              ["status", res.status],
              ["expires", when(res.expiresAt)],
            ],
            ctx.out.style,
          ),
        () => res.status,
      );
    },
  },
  {
    path: "connect device approve",
    summary: "Approve (or deny) a device code. This is what the browser page does.",
    ops: ["approveDeviceConnect"],
    args: [
      { name: "code", required: true, description: "The code the tool shows, e.g. BCDF-GH23." },
    ],
    flags: [
      { name: "deny", type: "boolean", description: "Deny the request instead of approving it." },
    ],
    examples: [
      "agenticpages connect device approve BCDF-GH23",
      "agenticpages connect device approve BCDF-GH23 --deny",
    ],
    async run(ctx) {
      const approve = !ctx.bool("deny");
      const res = await ctx.api.request("POST", "/api/connect/device/approve", {
        json: { userCode: ctx.arg("code"), approve },
      });
      ctx.out.data(res, () =>
        approve ? "Approved. The tool signs itself in within a few seconds." : "Denied.",
      );
    },
  },

  // --- apps and users (admin) ---
  {
    path: "apps list",
    summary: "Admins: list registered apps.",
    ops: ["listApps"],
    args: [],
    flags: [],
    examples: ["agenticpages apps list"],
    async run(ctx) {
      const res = await ctx.api.request<{
        apps: { id: string; name: string; appId: string; callbackUrl: string }[];
      }>("GET", "/api/apps");
      ctx.out.data(
        res,
        () =>
          listOrEmpty(
            res.apps,
            () =>
              table(
                ["ID", "NAME", "APP ID", "CALLBACK"],
                res.apps.map((a) => [a.id, a.name, a.appId, a.callbackUrl]),
                ctx.out.style,
              ),
            "No apps.",
            ctx,
          ),
        () => res.apps.map((a) => a.id).join("\n"),
      );
    },
  },
  {
    path: "apps create",
    summary: "Admins: register an app. The secret is shown once.",
    ops: ["createApp"],
    args: [],
    flags: [
      { name: "name", type: "string", value: "<text>", description: "App name." },
      {
        name: "callback",
        type: "string",
        value: "<url>",
        description: "https callback address (http only for localhost).",
      },
    ],
    examples: ["agenticpages apps create --name 'My tool' --callback https://example.com/callback"],
    async run(ctx) {
      if (!ctx.has("name") || !ctx.has("callback")) {
        throw new UsageError("Pass --name and --callback");
      }
      const res = await ctx.api.request<{
        app: { id: string; appId: string; name: string };
        appSecret: string;
      }>("POST", "/api/apps", {
        json: { name: ctx.str("name"), callbackUrl: ctx.str("callback") },
      });
      ctx.out.data(
        res,
        () =>
          `Registered ${res.app.name}.\n\n${details(
            [
              ["id", res.app.id],
              ["app id", res.app.appId],
              ["app secret", res.appSecret],
            ],
            ctx.out.style,
          )}\n\nCopy the secret now, it is not shown again.`,
        () => `${res.app.appId}\n${res.appSecret}`,
      );
    },
  },
  {
    path: "apps update",
    summary: "Admins: rename an app or change its callback.",
    ops: ["updateApp"],
    args: [{ name: "id", required: true, description: "App row id (ap_...) from `apps list`." }],
    flags: [
      { name: "name", type: "string", value: "<text>", description: "New name." },
      { name: "callback", type: "string", value: "<url>", description: "New callback address." },
    ],
    examples: ["agenticpages apps update ap_a1b2c3d4e5f6g7h8 --name 'New name'"],
    async run(ctx) {
      if (!ctx.has("name") && !ctx.has("callback")) {
        throw new UsageError("Nothing to change", "Pass --name and/or --callback.");
      }
      const res = await ctx.api.request<{ app: { name: string; callbackUrl: string } }>(
        "PATCH",
        `/api/apps/${enc(ctx.arg("id"))}`,
        { json: { name: ctx.str("name"), callbackUrl: ctx.str("callback") } },
      );
      ctx.out.data(res, () => `Updated ${res.app.name} (${res.app.callbackUrl}).`);
    },
  },
  {
    path: "apps reset",
    summary: "Admins: reset an app's id and secret. The old pair stops working.",
    ops: ["resetAppCredentials"],
    args: [{ name: "id", required: true, description: "App row id (ap_...)." }],
    flags: [],
    examples: [
      "agenticpages apps reset ap_a1b2c3d4e5f6g7h8",
      "agenticpages apps reset ap_a1b2c3d4e5f6g7h8 --yes --json",
    ],
    async run(ctx) {
      await ctx.confirm(
        `Reset the credentials of ${ctx.arg("id")}? The old app id and secret stop working.`,
      );
      const res = await ctx.api.request<{ app: { appId: string }; appSecret: string }>(
        "POST",
        `/api/apps/${enc(ctx.arg("id"))}/reset-credentials`,
      );
      ctx.out.data(
        res,
        () =>
          `${details(
            [
              ["app id", res.app.appId],
              ["app secret", res.appSecret],
            ],
            ctx.out.style,
          )}\n\nCopy the secret now, it is not shown again.`,
        () => `${res.app.appId}\n${res.appSecret}`,
      );
    },
  },
  {
    path: "apps delete",
    summary: "Admins: delete an app and revoke the keys it issued.",
    ops: ["deleteApp"],
    args: [{ name: "id", required: true, description: "App row id (ap_...)." }],
    flags: [],
    examples: ["agenticpages apps delete ap_a1b2c3d4e5f6g7h8 --yes"],
    async run(ctx) {
      await ctx.confirm(`Delete app ${ctx.arg("id")} and revoke every key it issued?`);
      const res = await ctx.api.request("DELETE", `/api/apps/${enc(ctx.arg("id"))}`);
      ctx.out.data(res, () => `Deleted ${ctx.arg("id")}.`);
    },
  },
  {
    path: "users list",
    summary: "Admins: list users.",
    ops: ["listUsers"],
    args: [],
    flags: [
      ...pageFlags,
      {
        name: "search",
        type: "string",
        value: "<text>",
        description: "Match part of an email or name.",
      },
    ],
    examples: ["agenticpages users list --search ann"],
    async run(ctx) {
      const res = await ctx.api.request<{
        users: { id: string; email: string; isAdmin: boolean; createdAt: string }[];
        page: Page;
      }>("GET", "/api/users", { query: { ...paging(ctx), search: ctx.str("search") } });
      ctx.out.data(
        res,
        () =>
          listOrEmpty(
            res.users,
            () =>
              table(
                ["ID", "EMAIL", "ADMIN", "JOINED"],
                res.users.map((u) => [u.id, u.email, u.isAdmin ? "yes" : "", when(u.createdAt)]),
                ctx.out.style,
              ),
            "No users.",
            ctx,
            res.page,
          ),
        () => res.users.map((u) => u.id).join("\n"),
      );
    },
  },
  {
    path: "users admin",
    summary: "Admins: make someone an admin, or not.",
    ops: ["setUserAdmin"],
    args: [{ name: "id", required: true, description: "User id (us_...)." }],
    flags: [
      { name: "on", type: "boolean", description: "Make the user an admin." },
      { name: "off", type: "boolean", description: "Remove admin rights." },
    ],
    examples: [
      "agenticpages users admin us_a1b2c3d4e5f6g7h8 --on",
      "agenticpages users admin us_a1b2c3d4e5f6g7h8 --off",
    ],
    async run(ctx) {
      if (Boolean(ctx.bool("on")) === Boolean(ctx.bool("off"))) {
        throw new UsageError("Pass exactly one of --on or --off");
      }
      const res = await ctx.api.request<{ user: { email: string; isAdmin: boolean } }>(
        "PATCH",
        `/api/users/${enc(ctx.arg("id"))}/admin`,
        { json: { isAdmin: Boolean(ctx.bool("on")) } },
      );
      ctx.out.data(
        res,
        () => `${res.user.email} is ${res.user.isAdmin ? "now an admin" : "no longer an admin"}.`,
      );
    },
  },
  ...TEAM_COMMANDS,
];
