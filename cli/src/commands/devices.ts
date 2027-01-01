import { table } from "../output";
import { teamReplies } from "../replies/team";
import { resolveSite } from "../resolve-site";
import type { Command, Ctx } from "../types";
import { ws } from "./workspace-id";
import { enc, wsFlag, siteArg, filterSite, deviceDays } from "./workspace-options";

async function showDevices(
  ctx: Ctx,
  url: string,
  scope: "site" | "workspace" = "workspace",
): Promise<void> {
  const query =
    scope === "site"
      ? { days: ctx.num("days") }
      : {
          days: ctx.num("days"),
          site: ctx.str("site"),
          visitor: ctx.str("visitor"),
          source: ctx.str("source"),
          kind: ctx.str("kind"),
        };
  const res = await ctx.api.request("GET", url, { check: teamReplies.devices, query });
  ctx.out.data(res, () =>
    [
      `${res.days} days · ${res.source}${res.enabled ? "" : " · paused"}`,
      table(
        ["DEVICE", res.source === "viewer" ? "OPENS" : "VIEWS", "CLICKS", "SESSIONS"],
        res.items.map((device) => [
          device.device,
          String(device.views),
          String(device.clicks ?? "-"),
          String(device.sessions ?? "-"),
        ]),
        ctx.out.style,
      ),
    ].join("\n"),
  );
}

export const devicesCommands: Command[] = [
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
        "site",
      );
    },
  },
];
