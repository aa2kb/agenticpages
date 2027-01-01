import type { Tool } from "../tool-types";
import { readSite } from "./read-site";
import { requestData } from "./request-data";
import { requireSite } from "./require-site";
import { SITE_PROPERTY } from "./site-property";

/** Chooses who can view a site. */
export const setSiteAccess: Tool = {
  name: "set_site_access",
  description:
    "Choose who can view a site: public (anyone), gated (anyone who verifies their email with a code) or private (only listed emails). " +
    "Changing the level signs current viewers out. Pass `emails` to allow people on a private site.",
  inputSchema: {
    type: "object",
    properties: {
      site: SITE_PROPERTY,
      accessLevel: { type: "string", enum: ["public", "gated", "private"] },
      emails: {
        type: "array",
        items: { type: "string" },
        description: "Emails to add to the site's private list.",
      },
    },
    required: ["site", "accessLevel"],
  },
  annotations: { title: "Set site access", destructiveHint: false, idempotentHint: true },
  async run({ accessLevel, emails, site: reference }, call) {
    const { path } = await requireSite(call, reference);
    const json = { accessLevel };
    const updated = await requestData(call, { method: "PATCH", path: `${path}/access`, json });
    const asked: unknown[] = Array.isArray(emails) ? emails : [];
    const shared = asked.filter((email) => typeof email === "string");
    for (const email of shared) {
      // One at a time, so the API's limits count them as they come.
      await requestData(call, { method: "POST", path: `${path}/shares`, json: { email } });
    }
    return { status: 200, data: { site: readSite(updated), shared } };
  },
};
