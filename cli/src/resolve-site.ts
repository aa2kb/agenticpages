import { clientReplies } from "./replies/client";
import { CliError } from "./types";
import type { Api } from "./types";

const maxPages = 20;
/**
 * `st_...` ids pass through. Anything else is looked up by address (`my-site`, `acme.agenticpages.dev/my-site`)
 * or name, in this workspace or the current one.
 */
export async function resolveSite(api: Api, ref: string, workspace?: string): Promise<string> {
  if (/^st_[A-Za-z0-9]+$/.test(ref)) return ref;
  const [address = ""] = ref.replace(/^https?:\/\//i, "").split(/[?#]/, 1);
  const [host = ""] = address.split("/", 1);
  const wanted = host.toLowerCase();
  for (let page = 1; page <= maxPages; page++) {
    const res = await api.request("GET", "/api/sites", {
      check: clientReplies.findSites,
      query: { page, limit: 100, workspace },
    });
    const hit =
      res.sites.find((site) => {
        const root = site.url.replace(/^https?:\/\//i, "");
        if (!address.includes("/")) return site.subdomain === wanted || root === wanted;
        return Boolean(root) && (address === root || address.startsWith(`${root}/`));
      }) ??
      (address.includes("/")
        ? undefined
        : res.sites.find((site) => site.name.toLowerCase() === wanted));
    if (hit) return hit.id;
    if (page >= res.page.pages) break;
  }
  throw new CliError(`No site of yours matches "${ref}"`, {
    code: "not_found",
    status: 404,
    hint: "Use a site id (st_...) or its address. `agenticpages sites list` shows them.",
  });
}
