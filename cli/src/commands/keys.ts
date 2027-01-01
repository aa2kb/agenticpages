import { accessReplies } from "../replies/access";
import { siteReplies } from "../replies/site";
import type { Command } from "../types";
import { keysTable } from "./keys-table";
import { enc } from "./site-options";

export const keysCommands: Command[] = [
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
      const res = await ctx.api.request("POST", "/api/api-keys", {
        check: accessReplies.keysCreate,
        json: { name: ctx.arg("name") },
      });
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
      const res = await ctx.api.request("GET", "/api/api-keys", { check: accessReplies.keysList });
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
      const res = await ctx.api.request("DELETE", `/api/api-keys/${enc(ctx.arg("id"))}`, {
        check: siteReplies.acknowledgement,
      });
      ctx.out.data(res, () => `Revoked ${ctx.arg("id")}.`);
    },
  },
];
