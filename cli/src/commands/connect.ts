import { details, when } from "../output";
import { accessReplies } from "../replies/access";
import { siteReplies } from "../replies/site";
import { UsageError } from "../types";
import type { Command } from "../types";
import { keysTable } from "./keys-table";
import { enc } from "./site-options";

export const connectCommands: Command[] = [
  {
    path: "connect app-info",
    summary: "Look up a registered app by its app id.",
    ops: ["getConnectAppInfo"],
    args: [{ name: "app-id", required: true, description: "App id (app_...)." }],
    flags: [],
    examples: ["agenticpages connect app-info app_example"],
    async run(ctx) {
      const res = await ctx.api.request("GET", "/api/connect/app-info", {
        check: accessReplies.connectAppInfo,
        query: { app_id: ctx.arg("app-id") },
      });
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
      const res = await ctx.api.request("POST", "/api/connect/authorize", {
        check: accessReplies.connectAuthorize,
        json: { appId: ctx.arg("app-id") },
      });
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
      const res = await ctx.api.request("POST", "/api/connect/exchange", {
        check: accessReplies.connectExchange,
        json: { appId, appSecret, code },
      });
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
      const res = await ctx.api.request("GET", "/api/connect/connections", {
        check: accessReplies.connectList,
      });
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
      const res = await ctx.api.request(
        "DELETE",
        `/api/connect/connections/${enc(ctx.arg("id"))}`,
        { check: siteReplies.acknowledgement },
      );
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
      const res = await ctx.api.request("GET", "/api/connect/device/lookup", {
        check: accessReplies.connectDeviceShow,
        query: { userCode: ctx.arg("code") },
      });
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
        check: siteReplies.acknowledgement,
        json: { userCode: ctx.arg("code"), approve },
      });
      ctx.out.data(res, () =>
        approve ? "Approved. The tool signs itself in within a few seconds." : "Denied.",
      );
    },
  },
];
