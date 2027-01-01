import type { Bindings } from "../types";

/** List the configured domains available for site names. */
export const availableDomains = (
  env: Pick<Bindings, "BASE_DOMAIN" | "WORKSPACE_VIEWER">,
): string[] => (env.WORKSPACE_VIEWER === "1" ? [] : [env.BASE_DOMAIN]);
