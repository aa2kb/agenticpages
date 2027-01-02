import { findByReference } from "./find-by-reference";
import type { Place } from "./find-by-reference";
import { clientReplies } from "./replies/client";
import { CliError } from "./types";
import type { Ctx } from "./types";

/** The lists that together hold every page that you can open in a workspace. */
const VIEWS = ["sites", "archive"] as const;

/** Finds a page that you can open in the chosen workspace, also when someone else owns it, by id, address or name. */
export async function findPage(ctx: Ctx, ref: string): Promise<Place> {
  const workspace = ctx.str("workspace") ?? "current";
  // The server searches names and labels. An id or a link is looked up in the whole list.
  const isSearchable = !/^st_|[./?#]/u.test(ref);
  const lists = VIEWS.map((view) => async (page: number) => {
    const res = await ctx.api.request(
      "GET",
      `/api/workspaces/${encodeURIComponent(workspace)}/pages/rows`,
      {
        check: clientReplies.findPages,
        query: { view, page, limit: 100, q: isSearchable ? ref.trim() : undefined },
      },
    );
    return { items: res.pages, pages: res.page.pages };
  });
  const found = await findByReference(ref, lists);
  if (found !== null) return found;
  throw new CliError(`No page that you can open in this workspace matches "${ref}"`, {
    code: "not_found",
    status: 404,
    hint: "Use its id (st_...) or address, or choose another workspace with --workspace. `agenticpages pages list --view sites` shows them.",
  });
}
