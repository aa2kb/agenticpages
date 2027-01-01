import type { SiteRecord } from "./site-record";

/** The newest version before the live one, or undefined when there is none. */
export function findOlderVersion(
  versions: readonly SiteRecord[],
  liveVersion: unknown,
): number | undefined {
  const live = versions.find(({ active }) => active === true)?.version ?? liveVersion;
  const older = versions
    .map(({ version }) => version)
    .filter((version) => typeof version === "number")
    .filter((version) => typeof live !== "number" || version < live);
  return older.length === 0 ? undefined : Math.max(...older);
}
