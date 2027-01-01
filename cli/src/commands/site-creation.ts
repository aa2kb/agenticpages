import { pageLine, table } from "../output";
import { siteReplies } from "../replies/site";
import { siteBlock } from "../site-block";
import type { Site } from "../site-block";
import { UsageError } from "../types";
import type { Command, Ctx } from "../types";
import { checkKind } from "./check-kind";
import { paging } from "./paging";
import { pageFlags, LEVELS, kindFlag, sourceFlag } from "./site-options";

const sitesTable = (sites: Site[], ctx: Ctx): string =>
  sites.length === 0
    ? ctx.out.style.dim(
        "No sites yet. Make one with `agenticpages publish <dir>` or `agenticpages sites create`.",
      )
    : table(
        ["ID", "NAME", "URL", "ACCESS", "LIVE"],
        sites.map((site) => [
          site.id,
          site.name,
          site.url,
          site.accessLevel,
          site.activeVersion === null ? "-" : `v${site.activeVersion}`,
        ]),
        ctx.out.style,
      );

export const siteCreationCommands: Command[] = [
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
      const res = await ctx.api.request("POST", "/api/sites", {
        check: siteReplies.siteDetail,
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
      const res = await ctx.api.request("GET", "/api/sites", {
        check: siteReplies.sitesList,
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
];
