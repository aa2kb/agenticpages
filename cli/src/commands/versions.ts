import { bytes, table, when } from "../output";
import type { Result } from "../replies/check";
import { contentReplies } from "../replies/content";
import { CliError } from "../types";
import type { Command, Ctx } from "../types";
import { intArg } from "./integer-argument";
import { plural } from "./plural";
import { sid } from "./site-id";
import { siteArg, siteWorkspace, versionArg } from "./site-options";

type Version = Result<typeof contentReplies.versionDetail>["version"];
function previousVersion(versions: Version[], live: number | null): Version | undefined {
  if (live === null) return undefined;
  let previous: Version | undefined;
  for (const version of versions) {
    if (
      version.version > 0 &&
      version.version < live &&
      (!previous || version.version > previous.version)
    ) {
      previous = version;
    }
  }
  return previous;
}
const versionsTable = (versions: Version[], ctx: Ctx): string =>
  table(
    ["VERSION", "LIVE", "FILES", "SIZE", "DEFAULT PAGE", "CREATED"],
    versions.map((version) => [
      String(version.version),
      version.active ? "yes" : "",
      String(version.fileCount),
      bytes(version.totalSize),
      version.defaultPage ?? "-",
      when(version.createdAt),
    ]),
    ctx.out.style,
  );

export const versionsCommands: Command[] = [
  {
    path: "versions create",
    summary: "Start a new version. It is not live until you activate it.",
    ops: ["createVersion"],
    args: [siteArg],
    flags: [
      siteWorkspace,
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
      const res = await ctx.api.request("POST", `/api/sites/${await sid(ctx)}/versions`, {
        check: contentReplies.versionDetail,
        query: {
          baseVersion: ctx.num("base-version"),
          empty: ctx.bool("empty") ? "true" : undefined,
        },
      });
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
    flags: [siteWorkspace],
    examples: ["agenticpages versions list my-portfolio"],
    async run(ctx) {
      const res = await ctx.api.request("GET", `/api/sites/${await sid(ctx)}/versions`, {
        check: contentReplies.versionsList,
      });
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
      siteWorkspace,
      {
        name: "expected-active",
        type: "number",
        value: "<n>",
        description: "Fail if the live version changed.",
      },
    ],
    examples: ["agenticpages versions activate my-portfolio 3"],
    async run(ctx) {
      const res = await ctx.api.request("PUT", `/api/sites/${await sid(ctx)}/active-version`, {
        check: contentReplies.versionsActivate,
        json: { version: intArg(ctx, "version"), expectedActive: ctx.num("expected-active") },
      });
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
    flags: [siteWorkspace],
    examples: ["agenticpages versions rollback my-portfolio"],
    async run(ctx) {
      const id = await sid(ctx);
      const list = await ctx.api.request("GET", `/api/sites/${id}/versions`, {
        check: contentReplies.versionsList,
      });
      const live = list.activeVersion;
      const earlier = previousVersion(list.versions, live);
      if (live === null || !earlier) {
        throw new CliError("There is no earlier version to go back to", {
          code: "no_earlier_version",
        });
      }
      const res = await ctx.api.request("PUT", `/api/sites/${id}/active-version`, {
        check: contentReplies.versionsActivate,
        json: { version: earlier.version },
      });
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
    flags: [siteWorkspace],
    examples: ["agenticpages versions default-page my-portfolio 3 about.html"],
    async run(ctx) {
      const res = await ctx.api.request(
        "PUT",
        `/api/sites/${await sid(ctx)}/versions/${intArg(ctx, "version")}/default-page`,
        { check: contentReplies.versionDetail, json: { defaultPage: ctx.arg("file") } },
      );
      ctx.out.data(
        res,
        () => `Version ${res.version.version} now opens ${res.version.defaultPage}.`,
      );
    },
  },
];
