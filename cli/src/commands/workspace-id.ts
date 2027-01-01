import type { Ctx } from "../types";
import { enc } from "./workspace-options";
/** Encode the workspace argument for a route, defaulting to the current workspace. */
export const ws = (ctx: Ctx): string => enc(ctx.str("workspace") ?? "current");
