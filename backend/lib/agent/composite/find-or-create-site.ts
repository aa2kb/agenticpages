import type { ApiCall } from "../tool-types";
import { findSite } from "./find-site";
import { readSite } from "./read-site";
import { requestData } from "./request-data";
import type { SiteRecord } from "./site-record";
import { stopTool } from "./stop-tool";

type PublishSite = { readonly created: boolean; readonly site: SiteRecord };
type Arguments = Record<string, unknown>;

const NOT_FOUND = 404;
const CONFLICT = 409;

/** Publishing never changes who can open a site that exists: another audience stops the tool. */
function checkAudience({ accessLevel: current }: SiteRecord, asked: unknown): void {
  if (asked === undefined || asked === current) return;
  stopTool(
    "access_differs",
    `This site exists and its access level is ${String(current)}. Nothing was published. Leave out \`accessLevel\`, or change it first with set_site_access`,
    CONFLICT,
  );
}

async function createSite(call: ApiCall, name: string, args: Arguments): Promise<SiteRecord> {
  const { accessLevel, description, workspace } = args;
  const json = {
    name,
    subdomain: name.toLowerCase(),
    accessLevel,
    workspaceId: workspace,
    ...(typeof description === "string" && { description }),
  };
  return readSite(await requestData(call, { method: "POST", path: "/api/sites", json }));
}

/** Finds the site to publish to, or creates it when the name does not exist yet. */
export async function findOrCreateSite(call: ApiCall, args: Arguments): Promise<PublishSite> {
  const { accessLevel, create, site: reference, workspace } = args;
  if (typeof reference !== "string" || reference.trim() === "") {
    return stopTool("invalid_request", "`site` is required");
  }
  const found = await findSite(call, { reference, workspace });
  if (found !== null) {
    checkAudience(found, accessLevel);
    return { created: false, site: found };
  }
  if (create === false) {
    return stopTool(
      "not_found",
      `No site "${reference}" found for this key and \`create\` is false`,
      NOT_FOUND,
    );
  }
  return { created: true, site: await createSite(call, reference.trim(), args) };
}
