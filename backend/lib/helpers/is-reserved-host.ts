import { HOST_LABELS } from "./reserved-labels";

const PREFIXES = ["clkmail", "clk-", "clk.", "xn--"];

/** Check the platform hostnames, deployed DNS names and reserved prefixes. */
export function isReservedHost(label: string, extra: readonly string[] = []): boolean {
  const host = label.toLowerCase();
  return (
    HOST_LABELS.includes(host) || extra.includes(host) || PREFIXES.some((p) => host.startsWith(p))
  );
}
