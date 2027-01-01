import { table, when } from "../output";
import { accessReplies } from "../replies/access";
import { UsageError } from "../types";
import type { Command } from "../types";
import { listOrEmpty } from "./list-or-empty";
import { paging } from "./paging";
import { pageFlags, enc } from "./site-options";

export const usersCommands: Command[] = [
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
      const res = await ctx.api.request("GET", "/api/users", {
        check: accessReplies.usersList,
        query: { ...paging(ctx), search: ctx.str("search") },
      });
      ctx.out.data(
        res,
        () =>
          listOrEmpty({
            rows: res.users,
            body: () =>
              table(
                ["ID", "EMAIL", "ADMIN", "JOINED"],
                res.users.map((u) => [u.id, u.email, u.isAdmin ? "yes" : "", when(u.createdAt)]),
                ctx.out.style,
              ),
            empty: "No users.",
            ctx,
            page: res.page,
          }),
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
      const res = await ctx.api.request("PATCH", `/api/users/${enc(ctx.arg("id"))}/admin`, {
        check: accessReplies.usersAdmin,
        json: { isAdmin: Boolean(ctx.bool("on")) },
      });
      ctx.out.data(
        res,
        () => `${res.user.email} is ${res.user.isAdmin ? "now an admin" : "no longer an admin"}.`,
      );
    },
  },
];
