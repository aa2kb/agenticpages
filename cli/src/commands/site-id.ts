import { resolveSite } from "../resolve-site";
import type { Ctx } from "../types";
/** Resolve a site address or id from the command arguments. */
export const sid = async (ctx: Ctx): Promise<string> =>
  resolveSite(ctx.api, ctx.arg("site"), ctx.str("workspace"));
