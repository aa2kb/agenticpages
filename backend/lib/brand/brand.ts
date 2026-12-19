/**
 * The AgenticPages logo: the mark (an "A" of stacked browser pages inside an orbit) and the "agentic pages" wordmark.
 * Traced from the master artwork, so every use (favicon, site and docs nav, console, README banner, gate pages)
 * draws the same shapes. Paths are single-colour: fill them with currentColor or BRAND_INK.
 * scripts/brand-assets.ts writes the static files (public/favicon.svg, public/brand/*.svg); see docs/brand.md.
 */
import { MARK_PATH, WORDMARK_PATH } from "./brand-paths";

/** Ink colour of the master artwork (deep navy). On dark backgrounds the logo is drawn in white. */
export const BRAND_INK = "#0E1833";

export type BrandShape = { viewBox: string; x: number; y: number; width: number; height: number; d: string };

/** The mark, in the coordinates it was traced in (a square around the shape). */
export const MARK: BrandShape = { viewBox: "24 28 770 770", x: 24, y: 28, width: 770, height: 770, d: MARK_PATH };

/** The wordmark "agentic pages". */
export const WORDMARK: BrandShape = { viewBox: "36 38 1234 185", x: 36, y: 38, width: 1234, height: 185, d: WORDMARK_PATH };

const doc = (viewBox: string, title: string, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}"><title>${title}</title>${body}</svg>\n`;

/** The mark on its own, in one colour. */
export function markSvg(fill = BRAND_INK): string {
  return doc(MARK.viewBox, "AgenticPages", `<path fill="${fill}" fill-rule="evenodd" d="${MARK.d}"/>`);
}

/** The favicon: the mark in navy, or white when the browser is in dark mode. */
export function faviconSvg(): string {
  const style = `<style>path{fill:${BRAND_INK}}@media (prefers-color-scheme:dark){path{fill:#fff}}</style>`;
  return doc(MARK.viewBox, "AgenticPages", `${style}<path fill-rule="evenodd" d="${MARK.d}"/>`);
}

/** The wordmark on its own. */
export function wordmarkSvg(fill = BRAND_INK): string {
  return doc(WORDMARK.viewBox, "agentic pages", `<path fill="${fill}" fill-rule="evenodd" d="${WORDMARK.d}"/>`);
}

/** The full logo, mark above wordmark, laid out as in the master artwork. */
export function logoSvg(fill = BRAND_INK): string {
  // Where the two traced pieces sit in the 2048 x 2048 master artwork.
  const body = `<g fill="${fill}" fill-rule="evenodd"><path transform="translate(600 480)" d="${MARK.d}"/><path transform="translate(370 1290)" d="${WORDMARK.d}"/></g>`;
  // Shape bounds in the artwork: x 407.8 to 1637.3, y 541.4 to 1510.7, plus 20 units of padding.
  return doc("388 521 1270 1010", "AgenticPages", body);
}

/** SVG markup (no outer <svg>) that draws the mark and wordmark side by side, `height` units tall, from (0, 0). */
export function horizontalLogoBody(fill: string, height: number): { body: string; width: number } {
  const markScale = height / MARK.height;
  const wordH = height * 0.42;
  const wordScale = wordH / WORDMARK.height;
  const gap = height * 0.16;
  const wordX = height + gap;
  const width = Math.ceil(wordX + WORDMARK.width * wordScale);
  const body =
    `<g fill="${fill}" fill-rule="evenodd">` +
    `<path transform="scale(${markScale.toFixed(5)}) translate(${-MARK.x} ${-MARK.y})" d="${MARK.d}"/>` +
    `<path transform="translate(${wordX.toFixed(2)} ${((height - wordH) / 2 + wordH * 0.08).toFixed(2)}) scale(${wordScale.toFixed(5)}) translate(${-WORDMARK.x} ${-WORDMARK.y})" d="${WORDMARK.d}"/>` +
    `</g>`;
  return { body, width };
}

/** Mark and wordmark side by side, for headers and banners. */
export function logoHorizontalSvg(fill = BRAND_INK): string {
  const { body, width } = horizontalLogoBody(fill, 120);
  return doc(`0 0 ${width} 120`, "AgenticPages", body);
}
