import type { Bindings } from "../types";

export type HostKind =
  | { kind: "apex" }
  | { kind: "app" }
  | { kind: "www" }
  | { kind: "site"; label: string }
  | { kind: "custom"; hostname: string };

export { hostnameOf } from "./hostname-of";

/**
 * Which part of the product a request is for, by exact hostname (docs/decisions/user-content-domain.md).
 * Reserved labels other than `app` and `www` classify as `site` too; the site server answers them with 404.
 */
export function classifyHost(hostname: string, env: Pick<Bindings, "BASE_DOMAIN">): HostKind {
  const base = env.BASE_DOMAIN.toLowerCase();
  const host = hostname.toLowerCase();
  if (host === base) return { kind: "apex" };
  if (host === `app.${base}`) return { kind: "app" };
  if (host === `www.${base}`) return { kind: "www" };
  if (host.endsWith(`.${base}`)) {
    const label = host.slice(0, -(base.length + 1));
    if (!label.includes(".")) return { kind: "site", label };
    return { kind: "custom", hostname: host };
  }
  return { kind: "custom", hostname: host };
}
