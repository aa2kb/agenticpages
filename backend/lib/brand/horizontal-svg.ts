import { markBody } from "./mark-body";
import { BRAND_INK, WORDMARK } from "./shapes";
import { svg } from "./svg";

const HORIZONTAL = { width: 2764, height: 512 };
/** Render the mark and wordmark side by side. */
export function logoHorizontalSvg(fill = BRAND_INK): string {
  return svg(HORIZONTAL, `${markBody(fill)}<path fill="${fill}" d="${WORDMARK.d}"/>`);
}
