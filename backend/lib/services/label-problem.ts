import { reservedExtra, routingProblem } from "../helpers/reserved";
import type { Bindings } from "../types";

/** Explain why a subdomain label cannot be used. */
export function labelProblem(label: string, env: Bindings): string | null {
  return routingProblem(label, reservedExtra(env));
}
