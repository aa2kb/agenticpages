import type { Style } from "../types";
/** Pad labels before applying terminal styles to keep columns aligned. */
export function columns(rows: [string, string][], style: Style): string {
  const width = Math.max(0, ...rows.map(([a]) => a.length));
  return rows.map(([a, b]) => `  ${style.bold(a.padEnd(width))}  ${b}`).join("\n");
}
