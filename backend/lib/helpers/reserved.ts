import { reserved } from "./reserved-labels";
import { routingProblem } from "./routing-problem";

export { RESERVED_LABELS } from "./reserved-labels";
export { reservedExtra } from "./reserved-extra";
export { isReservedHost } from "./is-reserved-host";
export { isReservedLabel } from "./is-reserved-label";
export { routingProblem } from "./routing-problem";
/** Check new claims against every reserved name, including deploy-specific DNS labels. */
export function siteNameProblem(label: string, extra: readonly string[] = []): string | null {
  return routingProblem(label, extra) ?? (reserved.has(label) ? "This name is reserved" : null);
}
