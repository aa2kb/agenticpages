import type { Style } from "../types";
/** Render the pagination hint for a command result. */
export function pageLine(
  page: { total: number; page: number; limit: number; pages: number } | undefined,
  style: Style,
): string {
  if (!page) return "";
  return style.dim(
    `Page ${page.page} of ${page.pages} (${page.total} in total). Use --page and --limit to move.`,
  );
}
