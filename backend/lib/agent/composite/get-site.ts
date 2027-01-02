import type { Tool } from "../tool-types";
import { listRecords } from "./list-records";
import { readSite } from "./read-site";
import { requestData } from "./request-data";
import { requireSite } from "./require-site";
import { SITE_PROPERTIES } from "./site-property";

/** Gives one site with its versions. */
export const getSite: Tool = {
  name: "get_site",
  description: "Get one site that you can edit, with its settings, address, audience and versions.",
  inputSchema: { type: "object", properties: SITE_PROPERTIES, required: ["site"] },
  annotations: { title: "Get a site", readOnlyHint: true },
  async run(args, call) {
    const { path } = await requireSite(call, args);
    const [site, versions] = await Promise.all([
      requestData(call, { method: "GET", path }),
      requestData(call, { method: "GET", path: `${path}/versions` }),
    ]);
    return {
      status: 200,
      data: { site: readSite(site), versions: listRecords(versions, "versions") },
    };
  },
};
