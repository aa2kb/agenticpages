import { badRequest } from "../helpers/errors";
import { reservedExtra, siteNameProblem } from "../helpers/reserved";
import type { Bindings } from "../types";
import { availableDomains } from "./available-domains";
import { parseFqdn } from "./parse-fqdn";

export type DomainInput = {
  name?: string | undefined;
  domain?: string | undefined;
  fqdn?: string | undefined;
};

const under = (hostname: string, base: string): boolean =>
  hostname === base || hostname.endsWith(`.${base.toLowerCase()}`);

function organizationHost(
  env: Bindings,
  name: string,
  base?: string,
): { type: "organization"; hostname: string; subdomain: string; domain: string } {
  const domain = (base ?? env.BASE_DOMAIN).toLowerCase();
  if (!availableDomains(env).includes(domain)) {
    throw badRequest(`${domain} is not available`, "invalid_domain");
  }
  const label = name.trim().toLowerCase();
  const problem = siteNameProblem(label, reservedExtra(env));
  if (problem) throw badRequest(problem, "invalid_domain");
  return {
    type: "organization" as const,
    hostname: `${label}.${domain}`,
    subdomain: label,
    domain,
  };
}

/** Works out which host a request asks for, and what kind it is. Throws 400 when the input is not usable. */
export function resolveRequest(
  env: Bindings,
  input: DomainInput,
):
  | { type: "organization"; hostname: string; subdomain: string; domain: string }
  | { hostname: string; subdomain: string; domain: string; type: "custom" } {
  const wantsOrg = input.name !== undefined && input.name !== "";
  const wantsCustom = input.fqdn !== undefined && input.fqdn !== "";
  if (wantsOrg === wantsCustom) {
    throw badRequest(
      "Send either name (a name on our domain) or fqdn (your own domain), not both",
      "invalid_domain",
    );
  }

  if (wantsOrg && input.name !== undefined) return organizationHost(env, input.name, input.domain);
  const parsed = parseFqdn(input.fqdn ?? "");
  if (under(parsed.hostname, env.BASE_DOMAIN.toLowerCase())) {
    throw badRequest(`Use name for addresses on ${env.BASE_DOMAIN}`, "invalid_domain");
  }
  if (parsed.hostname === env.SAAS_CNAME_TARGET.toLowerCase()) {
    throw badRequest("That address is reserved", "invalid_domain");
  }
  return { type: "custom" as const, ...parsed };
}
