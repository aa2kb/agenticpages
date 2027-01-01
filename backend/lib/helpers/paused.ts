import type { Bindings } from "../types";
/** Read the operator maintenance flag from Worker bindings only. */
export const paused = (env: Pick<Bindings, "AP_READ_ONLY">): boolean =>
  Boolean(env.AP_READ_ONLY) && env.AP_READ_ONLY !== "0";
