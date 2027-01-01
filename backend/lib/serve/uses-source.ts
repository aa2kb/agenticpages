import type { Bindings } from "../types";

/** Check whether the site uses a separate origin for its files. */
export function usesSource(
  env: Pick<Bindings, "SOURCE_SITES" | "WORKSPACE_VIEWER">,
  label: string,
): boolean {
  return env.WORKSPACE_VIEWER === "1" || Boolean(env.SOURCE_SITES?.split(",").includes(label));
}
