import type { Tool } from "../tool-types";
import { findOlderVersion } from "./find-older-version";
import { listRecords } from "./list-records";
import { requestData } from "./request-data";
import { requireSite } from "./require-site";
import { SITE_PROPERTY } from "./site-property";
import { stopTool } from "./stop-tool";

const CONFLICT = 409;

/** Makes an older version of a site live again. */
export const rollbackSite: Tool = {
  name: "rollback_site",
  description:
    "Make an older version live again. Without `version` it goes back to the version before the live one.",
  inputSchema: {
    type: "object",
    properties: {
      site: SITE_PROPERTY,
      version: { type: "integer", minimum: 0, description: "The version number to make live." },
    },
    required: ["site"],
  },
  annotations: { title: "Roll back a site", destructiveHint: false, idempotentHint: true },
  async run(args, call) {
    const { path, site } = await requireSite(call, args.site);
    let version = typeof args.version === "number" ? args.version : undefined;
    if (version === undefined) {
      const data = await requestData(call, { method: "GET", path: `${path}/versions` });
      version = findOlderVersion(listRecords(data, "versions"), site.activeVersion);
    }
    if (version === undefined) {
      return stopTool("no_older_version", "There is no older version to go back to", CONFLICT);
    }
    await requestData(call, { method: "PUT", path: `${path}/active-version`, json: { version } });
    return {
      status: 200,
      data: { site: { id: site.id, url: site.url ?? null }, activeVersion: version },
    };
  },
};
