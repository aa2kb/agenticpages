import type { Bindings } from "../types";

export type HostKind =
  | { kind: "apex" }
  | { kind: "app" }
  | { kind: "www" }
  | { kind: "site"; label: string }
  | { kind: "custom"; hostname: string };

/** Lower-case hostname without port. */
export function hostnameOf(request: Request): string {
  return new URL(request.url).hostname.toLowerCase();
}

/**
 * Which part of the product a request is for, by exact hostname (docs/decisions/user-content-domain.md).
 * Reserved labels other than `app` and `www` classify as `site` too; the site server answers them with 404.
 */
export function classifyHost(hostname: string, env: Pick<Bindings, "BASE_DOMAIN">): HostKind {
  const base = env.BASE_DOMAIN.toLowerCase();
  const h = hostname.toLowerCase();
  if (h === base) return { kind: "apex" };
  if (h === `app.${base}`) return { kind: "app" };
  if (h === `www.${base}`) return { kind: "www" };
  if (h.endsWith(`.${base}`)) {
    const label = h.slice(0, -(base.length + 1));
    if (!label.includes(".")) return { kind: "site", label };
    return { kind: "custom", hostname: h };
  }
  return { kind: "custom", hostname: h };
}
