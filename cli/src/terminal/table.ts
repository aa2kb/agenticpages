import type { Style } from "../types";

function visibleWidth(value: string): number {
  const [prefix = "", ...segments] = value.split("\u001B");
  let length = prefix.length;
  for (const segment of segments) {
    const code = /^\[[0-9;]*m/.exec(segment);
    length += code ? segment.length - code[0].length : segment.length + 1;
  }
  return length;
}
/** Left-aligned columns separated by two spaces. */
export function table(headers: string[], rows: string[][], style: Style): string {
  const widths = headers.map((header, i) =>
    Math.max(visibleWidth(header), ...rows.map((r) => visibleWidth(r[i] ?? ""))),
  );
  const line = (cells: string[]): string =>
    cells
      .map((c, i) =>
        i === cells.length - 1
          ? c
          : c + " ".repeat((widths[i] ?? visibleWidth(c)) - visibleWidth(c)),
      )
      .join("  ")
      .replace(/\s+$/, "");
  return [style.dim(line(headers)), ...rows.map((row) => line(row))].join("\n");
}
