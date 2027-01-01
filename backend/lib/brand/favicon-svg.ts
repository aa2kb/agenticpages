import { markBody } from "./mark-body";
import { BRAND_INK, MARK, WHITE } from "./shapes";
import { svg } from "./svg";

/** Render the browser tab icon. */
export function faviconSvg(): string {
  const style = `<style>@media (prefers-color-scheme:dark){svg>rect{fill:${WHITE}}svg>g>g{fill:${BRAND_INK}}}</style>`;
  return svg(MARK, style + markBody());
}
