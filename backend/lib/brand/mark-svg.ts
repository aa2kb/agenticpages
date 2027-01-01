import { markBody } from "./mark-body";
import { BRAND_INK, MARK } from "./shapes";
import { svg } from "./svg";

/** Render the standalone brand mark in the requested color. */
export function markSvg(fill = BRAND_INK): string {
  return svg(MARK, markBody(fill));
}
