import { details } from "../output";
import { accountReplies } from "../replies/account";
import type { Ctx } from "../types";
/** Show the current user and authentication method. */
export async function whoami(ctx: Ctx): Promise<void> {
  const me = await ctx.api.request("GET", "/api/me", { check: accountReplies.identity });
  ctx.out.data(
    { ...me, apiUrl: ctx.api.apiUrl },
    () =>
      details(
        [
          ["email", me.user.email],
          ["id", me.user.id],
          ["admin", me.user.isAdmin ? "yes" : "no"],
          [
            "signed in with",
            me.via === "api_key" ? `API key (${ctx.config.keySource ?? "?"})` : me.via,
          ],
          ["api", ctx.api.apiUrl],
        ],
        ctx.out.style,
      ),
    () => me.user.email,
  );
}
