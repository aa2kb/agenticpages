import type { ApiCall } from "../tool-types";
import { findSite } from "./find-site";
import { sitePath } from "./site-path";
import type { SiteRecord } from "./site-record";
import { stopTool } from "./stop-tool";

/** A site that exists, with its API address. */
type FoundSite = { readonly id: string; readonly path: string; readonly site: SiteRecord };

const NOT_FOUND = 404;

/** Finds the site of a tool call, and stops the tool when there is none. */
export async function requireSite(call: ApiCall, reference: unknown): Promise<FoundSite> {
  if (typeof reference !== "string" || reference.trim() === "") {
    return stopTool(
      "invalid_request",
      "`site` is required: a site id (st_...), its address label or its name",
    );
  }
  const site = await findSite(call, reference);
  if (typeof site?.id !== "string" || site.id === "") {
    return stopTool(
      "not_found",
      `No site "${reference}" found for this key. Use list_sites to see your sites`,
      NOT_FOUND,
    );
  }
  return { id: site.id, path: sitePath(site.id), site };
}
