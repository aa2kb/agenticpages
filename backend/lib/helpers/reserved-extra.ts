/** Names taken at deploy time (`RESERVED_EXTRA`, comma separated): labels that already have DNS records. */
export function reservedExtra(env: object): string[] {
  if (!("RESERVED_EXTRA" in env) || typeof env.RESERVED_EXTRA !== "string") return [];
  return env.RESERVED_EXTRA.split(",")
    .map((label) => label.trim().toLowerCase())
    .filter(Boolean);
}
