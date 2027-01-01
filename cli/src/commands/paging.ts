import type { Ctx } from "../types";
/** Read optional page and limit parameters for a list request. */
export const paging = (ctx: Ctx): { page: number | undefined; limit: number | undefined } => ({
  page: ctx.num("page"),
  limit: ctx.num("limit"),
});
