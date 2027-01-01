import { details, table } from "../output";
import { accessReplies } from "../replies/access";
import { siteReplies } from "../replies/site";
import { UsageError } from "../types";
import type { Command } from "../types";
import { listOrEmpty } from "./list-or-empty";
import { enc } from "./site-options";

export const appsCommands: Command[] = [
  {
    path: "apps list",
    summary: "Admins: list registered apps.",
    ops: ["listApps"],
    args: [],
    flags: [],
    examples: ["agenticpages apps list"],
    async run(ctx) {
      const res = await ctx.api.request("GET", "/api/apps", { check: accessReplies.appsList });
      ctx.out.data(
        res,
        () =>
          listOrEmpty({
            rows: res.apps,
            body: () =>
              table(
                ["ID", "NAME", "APP ID", "CALLBACK"],
                res.apps.map((a) => [a.id, a.name, a.appId, a.callbackUrl]),
                ctx.out.style,
              ),
            empty: "No apps.",
            ctx,
          }),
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
      const res = await ctx.api.request("POST", "/api/apps", {
        check: accessReplies.appsCreate,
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
      const res = await ctx.api.request("PATCH", `/api/apps/${enc(ctx.arg("id"))}`, {
        check: accessReplies.appsUpdate,
        json: { name: ctx.str("name"), callbackUrl: ctx.str("callback") },
      });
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
      const res = await ctx.api.request(
        "POST",
        `/api/apps/${enc(ctx.arg("id"))}/reset-credentials`,
        { check: accessReplies.appsReset },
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
      const res = await ctx.api.request("DELETE", `/api/apps/${enc(ctx.arg("id"))}`, {
        check: siteReplies.acknowledgement,
      });
      ctx.out.data(res, () => `Deleted ${ctx.arg("id")}.`);
    },
  },
];
