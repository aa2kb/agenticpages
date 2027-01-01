import { STACKED_WORDMARK_PATH } from "./brand-paths";
import { markBody } from "./mark-body";
import { BRAND_INK } from "./shapes";
import { svg } from "./svg";

const STACKED = { width: 977, height: 722 };
/** Render the complete logo with the mark above the wordmark. */
export function logoSvg(fill = BRAND_INK): string {
  return svg(
    STACKED,
    `<g transform="translate(232.5 0) scale(1)">${markBody(fill)}</g><path fill="${fill}" d="${STACKED_WORDMARK_PATH}"/>`,
  );
}
