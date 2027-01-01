import type { Style } from "../types";
/** `label:  value` lines with aligned values. */
export function details(
  pairs: [string, string | number | boolean | null | undefined][],
  style: Style,
): string {
  const shown = pairs.filter(([, v]) => v !== undefined);
  const width = Math.max(0, ...shown.map(([k]) => k.length));
  return shown
    .map(([k, v]) => `${style.dim(`${k}:`.padEnd(width + 1))} ${v === null ? "-" : String(v)}`)
    .join("\n");
}
