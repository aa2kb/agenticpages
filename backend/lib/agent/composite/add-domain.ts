import type { Tool } from "../tool-types";
import { requireSite } from "./require-site";
import { SITE_PROPERTIES } from "./site-property";
import { stopTool } from "./stop-tool";

const isFilled = (value: unknown): boolean => typeof value === "string" && value.length > 0;

/** Adds an address to a site. */
export const addDomain: Tool = {
  name: "add_domain",
  description:
    "Add an address to a site. Give `name` for an extra address on the platform domain, or `fqdn` for a customer domain like www.example.com. " +
    "A customer domain returns the DNS records to create. It goes live once the user adds them; there is no approval step.",
  inputSchema: {
    type: "object",
    properties: {
      ...SITE_PROPERTIES,
      name: { type: "string", description: "A name on the platform domain, for example `docs`." },
      domain: {
        type: "string",
        description: "With `name`: which platform domain to use. Default: the main one.",
      },
      fqdn: {
        type: "string",
        description: "A full customer hostname, for example `www.example.com`.",
      },
    },
    required: ["site"],
  },
  annotations: { title: "Add a domain", destructiveHint: false },
  async run(args, call) {
    const { domain, fqdn, name } = args;
    const isCustom = isFilled(fqdn);
    if (isFilled(name) === isCustom) {
      return stopTool("invalid_request", "Give exactly one of `name` or `fqdn`");
    }
    const { path } = await requireSite(call, args);
    const json = isCustom ? { fqdn } : { name, ...(typeof domain === "string" && { domain }) };
    return call({ method: "POST", path: `${path}/domains`, json });
  },
};
