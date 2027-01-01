import { pageLine } from "../output";
import type { Result } from "../replies/check";
import type { siteReplies } from "../replies/site";
import type { Ctx } from "../types";

type Page = Result<typeof siteReplies.sitesList>["page"];
type ListOptions = { rows: unknown[]; body: () => string; empty: string; ctx: Ctx; page?: Page };
/** Render a list or its empty message with optional pagination. */
export const listOrEmpty = ({ rows, body, empty, ctx, page }: ListOptions): string =>
  [rows.length > 0 ? body() : ctx.out.style.dim(empty), page ? pageLine(page, ctx.out.style) : ""]
    .filter(Boolean)
    .join("\n");
