import { IGNORE_FILE } from "../files";
import { bytes, table } from "../output";
import { publish } from "../publish";
import { dryRun } from "../publishing/dry-run";
import type { DryRunResult } from "../publishing/dry-run";
import type { Command, Ctx } from "../types";
import { plural } from "./plural";
import { kindFlag } from "./site-options";

const pathLimit = 20;
const ignoreLimit = 5;
function planTarget(plan: DryRunResult, style: Ctx["out"]["style"]): string {
  if (plan.site) {
    return `Site: ${plan.site.name} (${plan.site.id}) at ${plan.site.url}${plan.comparedWith === null ? ", nothing published yet" : `, compared with version ${plan.comparedWith}`}`;
  }
  if (plan.createSite) {
    return `Would create the site ${plan.createSite.name}${plan.createSite.subdomain ? ` at ${plan.createSite.subdomain}` : ""}.`;
  }
  return style.dim("Not signed in: the site was not checked.");
}

async function showPlan(ctx: Ctx): Promise<void> {
  const { style } = ctx.out;
  const plan = await dryRun(ctx);
  const shown = plan.paths.filter((p) => p.status !== "unchanged");
  ctx.out.data(
    plan,
    () =>
      [
        style.bold("Dry run: nothing was changed."),
        planTarget(plan, style),
        `${plural(plan.files, "file")} (${bytes(plan.bytes)}): ${plan.upload} to upload (${bytes(plan.uploadBytes)}), ${plan.unchanged} unchanged.`,
        `Default page: ${plan.defaultPage ?? style.yellow("none")}. ${plan.activate ? "The new version would go live." : "The new version would not go live."}`,
        shown.length > 0
          ? table(
              ["STATUS", "PATH", "SIZE"],
              shown.slice(0, pathLimit).map((p) => [p.status, p.path, bytes(p.size)]),
              style,
            )
          : "",
        shown.length > pathLimit
          ? style.dim(`... and ${shown.length - pathLimit} more (use --json for the full list).`)
          : "",
        plan.ignored.length > 0
          ? style.dim(
              `${plan.ignored.length} left out by ${IGNORE_FILE}: ${plan.ignored.slice(0, ignoreLimit).join(", ")}${plan.ignored.length > ignoreLimit ? ", ..." : ""}`,
            )
          : "",
        plan.skipped
          ? style.dim(`${plan.skipped} hidden entr${plan.skipped === 1 ? "y" : "ies"} skipped.`)
          : "",
      ]
        .filter(Boolean)
        .join("\n"),
    () => shown.map((p) => p.path).join("\n"),
  );
}
export const publishCommands: Command[] = [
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
        description: "Workspace of the site, new or existing. Default: your current workspace.",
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
        await showPlan(ctx);
        return;
      }
      const result = await publish(ctx);
      ctx.out.data(
        result,
        () =>
          [
            `Published ${plural(result.files, "file")} (${bytes(result.bytes)}): ${result.uploaded} uploaded, ${result.reused} already stored.`,
            result.activated
              ? `Version ${result.version.version} is live at ${style.bold(result.url)}`
              : `Version ${result.version.version} is ready but not live. Run \`agenticpages versions activate ${result.site.id} ${result.version.version}\`.`,
            result.version.defaultPage
              ? ""
              : style.yellow(
                  "No default page: add an index.html or run `agenticpages versions default-page`.",
                ),
            result.ignored
              ? style.dim(
                  `${result.ignored} entr${result.ignored === 1 ? "y was" : "ies were"} left out by ${IGNORE_FILE}.`,
                )
              : "",
            result.skipped
              ? style.dim(
                  `${result.skipped} hidden or excluded entr${result.skipped === 1 ? "y was" : "ies were"} skipped.`,
                )
              : "",
          ]
            .filter(Boolean)
            .join("\n"),
        () => result.url,
      );
    },
  },
];
