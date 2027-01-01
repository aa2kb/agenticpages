import { details } from "../output";
import { accountReplies } from "../replies/account";
import { CliError } from "../types";
import type { Ctx } from "../types";
/** Report API health and whether a key was found. */
export async function status(ctx: Ctx): Promise<void> {
  const health = await ctx.api.request("GET", "/api/health", { check: accountReplies.health });
  const signedIn = ctx.api.hasKey;
  ctx.out.data(
    { ...health, apiUrl: ctx.api.apiUrl, signedIn },
    () =>
      details(
        [
          ["api", ctx.api.apiUrl],
          ["status", health.status],
          ["database", health.database ? "ok" : "down"],
          ["signed in", signedIn ? "yes (key found)" : "no"],
        ],
        ctx.out.style,
      ),
    () => health.status,
  );
  if (health.status !== "ok") {
    throw new CliError(`The server reports "${health.status}"`, {
      code: "unhealthy",
      reported: true,
    });
  }
}
