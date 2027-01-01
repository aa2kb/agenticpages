import { BRAND_INK, WORDMARK } from "./shapes";
import { svg } from "./svg";

/** Render the AgenticPages wordmark. */
export function wordmarkSvg(fill = BRAND_INK): string {
  return svg(WORDMARK, `<path fill="${fill}" d="${WORDMARK.d}"/>`);
}
