import type { Ctx } from "../types";
/** Format an empty result in the current terminal style. */
export const none = (ctx: Ctx, text: string): string => ctx.out.style.dim(text);
