import { ToolFailureError } from "../tool-failure-error";
import type { ApiCall } from "../tool-types";
import { findSite } from "./find-site";
import { readSite } from "./read-site";
import { requestData } from "./request-data";
import type { SiteRecord } from "./site-record";
import { stopTool } from "./stop-tool";

type PublishSite = { readonly created: boolean; readonly site: SiteRecord };

const NOT_FOUND = 404;

/** Finds a site by its name. A name that the API does not know gives null. */
async function findByName(call: ApiCall, name: string): Promise<SiteRecord | null> {
  try {
    return await findSite(call, name);
  } catch (error) {
    if (error instanceof ToolFailureError && error.result.status === NOT_FOUND) return null;
    throw error;
  }
}

/** Finds the site to publish to, or creates it when the name does not exist yet. */
export async function findOrCreateSite(
  call: ApiCall,
  args: Record<string, unknown>,
): Promise<PublishSite> {
  const { create, description, site: reference } = args;
  if (typeof reference !== "string" || reference.trim() === "") {
    return stopTool("invalid_request", "`site` is required");
  }
  const hasId = reference.startsWith("st_");
  const found = await (hasId ? findSite(call, reference) : findByName(call, reference));
  if (found !== null) return { created: false, site: found };
  if (hasId) return stopTool("not_found", `No site "${reference}" found for this key`, NOT_FOUND);
  if (create === false) {
    return stopTool(
      "not_found",
      `No site "${reference}" found for this key and \`create\` is false`,
      NOT_FOUND,
    );
  }
  const name = reference.trim();
  const json = {
    name,
    subdomain: name.toLowerCase(),
    ...(typeof description === "string" && { description }),
  };
  const data = await requestData(call, { method: "POST", path: "/api/sites", json });
  return { created: true, site: readSite(data) };
}
