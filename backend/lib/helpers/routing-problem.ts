import { isReservedHost } from "./is-reserved-host";
/** Why a site name can't be used, or null. 3-63 chars, a-z 0-9 and hyphen, not first/last hyphen. */
export function routingProblem(label: string, extra: readonly string[] = []): string | null {
  if (!/^[a-z0-9]([a-z0-9-]{1,61})[a-z0-9]$/.test(label)) {
    return "Use 3 to 63 lowercase letters, numbers or hyphens, not starting or ending with a hyphen";
  }
  if (label.includes("--")) return "Don't use two hyphens in a row";
  if (isReservedHost(label, extra)) return "This name is reserved";
  return null;
}
