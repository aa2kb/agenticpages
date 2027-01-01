import type { Bindings } from "../types";

/** Check whether hostname verification runs in simulation mode. */
export function isSimulated(env: Pick<Bindings, "SAAS_MODE">): boolean {
  return env.SAAS_MODE === "simulate";
}
