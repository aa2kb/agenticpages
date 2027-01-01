import { isReservedHost } from "./is-reserved-host";
import { reserved } from "./reserved-labels";
/** Include allocation-only restrictions when testing a proposed label. */
export function isReservedLabel(label: string, extra: readonly string[] = []): boolean {
  return reserved.has(label.toLowerCase()) || isReservedHost(label, extra);
}
