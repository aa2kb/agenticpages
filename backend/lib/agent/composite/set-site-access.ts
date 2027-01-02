import { ACCESS_LEVEL_TEXT, AccessLevelSchema } from "../../services/siteviews";
import type { ApiCall, Tool } from "../tool-types";
import { readSite } from "./read-site";
import { requestData } from "./request-data";
import { requireSite } from "./require-site";
import { SITE_PROPERTIES } from "./site-property";

const SETTINGS = {
  accessLevel: {
    type: "string",
    enum: AccessLevelSchema.options,
    description: ACCESS_LEVEL_TEXT,
  },
  commentsEnabled: { type: "boolean", description: "Comments on or off for this page." },
  audienceRole: {
    type: "string",
    enum: ["view", "comment"],
    description: "What the audience may do. Invited people keep the role of their invitation.",
  },
  commentVisibility: {
    type: ["string", "null"],
    enum: ["all", "own", null],
    description:
      "all: readers see every comment except internal notes. own: readers see their own comments and the team's. null: follow the workspace.",
  },
} as const;

/** Invites people to the page, one at a time, so that the API's limits count them as they come. */
async function invite(call: ApiCall, path: string, emails: unknown): Promise<string[]> {
  const asked: unknown[] = Array.isArray(emails) ? emails : [];
  const people = asked.filter((email) => typeof email === "string");
  for (const email of people) {
    await requestData(call, { method: "POST", path: `${path}/shares`, json: { email } });
  }
  return people;
}

/** Chooses who can open a site and how its comments work. */
export const setSiteAccess: Tool = {
  name: "set_site_access",
  description:
    "Choose who can open a site and how its comments work. Only people who can manage the site may use it. Give only what should change. " +
    "A new access level signs current viewers out. When the workspace has client access off, public and gated are refused; domain needs a verified domain with domain sharing on. " +
    "`emails` invites people to this page, whatever its level. CLI: agenticpages sites access",
  inputSchema: {
    type: "object",
    properties: {
      ...SITE_PROPERTIES,
      ...SETTINGS,
      emails: {
        type: "array",
        items: { type: "string" },
        description: "Emails to invite to the page. They can view it, or comment when that is on.",
      },
    },
    required: ["site"],
  },
  annotations: { title: "Set site access", destructiveHint: false, idempotentHint: true },
  async run(args, call) {
    const { path, site } = await requireSite(call, args);
    const given = Object.keys(SETTINGS).filter((name) => args[name] !== undefined);
    const json = Object.fromEntries(given.map((name) => [name, args[name]]));
    // Without any change the API says what is missing. Only an invitation leaves the settings alone.
    const isInvitation = given.length === 0 && Array.isArray(args.emails) && args.emails.length > 0;
    const updated = isInvitation
      ? site
      : await requestData(call, { method: "PATCH", path: `${path}/access`, json });
    const shared = await invite(call, path, args.emails);
    return { status: 200, data: { site: readSite(updated), shared } };
  },
};
