import { findByReference } from "./find-by-reference";
import { clientReplies } from "./replies/client";
import { CliError } from "./types";
import type { Api } from "./types";

/**
 * `st_...` ids pass through. Anything else is looked up in your own sites by address or name, in this workspace
 * or the current one.
 */
export async function resolveSite(api: Api, ref: string, workspace?: string): Promise<string> {
  if (/^st_[A-Za-z0-9]+$/.test(ref)) return ref;
  const site = await findByReference(ref, [
    async (page) => {
      const res = await api.request("GET", "/api/sites", {
        check: clientReplies.findSites,
        query: { page, limit: 100, workspace },
      });
      return { items: res.sites, pages: res.page.pages };
    },
  ]);
  if (site !== null) return site.id;
  throw new CliError(`No site of yours matches "${ref}"`, {
    code: "not_found",
    status: 404,
    hint: "Use a site id (st_...) or its address. `agenticpages sites list` shows them.",
  });
}
