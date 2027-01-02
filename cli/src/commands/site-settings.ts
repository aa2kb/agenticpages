import { table } from "../output";
import { siteReplies } from "../replies/site";
import { siteBlock } from "../site-block";
import { UsageError } from "../types";
import type { Command } from "../types";
import { checkKind } from "./check-kind";
import { listOrEmpty } from "./list-or-empty";
import { paging } from "./paging";
import { sid } from "./site-id";
import {
  siteArg,
  siteWorkspace,
  onlyWorkspace,
  pageFlags,
  kindFlag,
  sourceFlag,
} from "./site-options";

export const siteSettingsCommands: Command[] = [
  {
    path: "sites get",
    summary: "Show one site.",
    ops: ["getSite"],
    args: [siteArg],
    flags: [siteWorkspace],
    examples: [
      "agenticpages sites get my-portfolio",
      "agenticpages sites get st_a1b2c3d4e5f6g7h8 --json",
    ],
    async run(ctx) {
      const res = await ctx.api.request("GET", `/api/sites/${await sid(ctx)}`, {
        check: siteReplies.siteDetail,
      });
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
      siteWorkspace,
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
        folderId: folder?.trim() === "" ? null : folder,
      };
      if (Object.values(json).every((v) => v === undefined)) {
        throw new UsageError(
          "Nothing to change",
          "Pass --name, --subdomain, --description, --clear-description, --header, --analytics, --sandbox, --kind, --source or --folder.",
        );
      }
      const res = await ctx.api.request("PATCH", `/api/sites/${await sid(ctx)}`, {
        check: siteReplies.siteDetail,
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
    flags: [siteWorkspace],
    examples: [
      "agenticpages sites delete my-portfolio",
      "agenticpages sites delete my-portfolio --yes",
    ],
    async run(ctx) {
      const id = await sid(ctx);
      await ctx.confirm(`Delete site ${ctx.arg("site")}? It stops being served.`);
      const res = await ctx.api.request("DELETE", `/api/sites/${id}`, {
        check: siteReplies.acknowledgement,
      });
      ctx.out.data(res, () => `Deleted ${ctx.arg("site")}.`);
    },
  },
  {
    path: "sites links",
    summary: "List site links with owners and viewer counts.",
    ops: ["listSiteLinks"],
    args: [],
    flags: [...pageFlags, onlyWorkspace],
    examples: ["agenticpages sites links", "agenticpages sites links --limit 100 --json"],
    async run(ctx) {
      const res = await ctx.api.request("GET", "/api/sites/links", {
        check: siteReplies.sitesLinks,
        query: { ...paging(ctx), workspace: ctx.str("workspace") },
      });
      ctx.out.data(
        res,
        () =>
          listOrEmpty({
            rows: res.links,
            body: () =>
              table(
                ["NAME", "URL", "ACCESS", "OWNER", "VIEWERS"],
                res.links.map((link) => [
                  link.name,
                  link.url,
                  link.accessLevel,
                  link.ownerEmail,
                  String(link.viewerCount),
                ]),
                ctx.out.style,
              ),
            empty: "No sites.",
            ctx,
            page: res.page,
          }),
        () => res.links.map((l) => l.url).join("\n"),
      );
    },
  },
];
