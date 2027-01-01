import { MARK_PATH, STACKED_WORDMARK_PATH, WORDMARK_PATH } from "./brand-paths";

export const BRAND_INK = "#0E1833";
export const BRAND_ACCENT = "#FF5C35";
const WHITE = "#FFFFFF";

export type BrandShape = {
  viewBox: string;
  x: number;
  y: number;
  width: number;
  height: number;
  d: string;
};

/** Single-color masks for clients that can only fill a path. */
export const MARK: BrandShape = {
  viewBox: "0 0 512 512",
  x: 0,
  y: 0,
  width: 512,
  height: 512,
  d: MARK_PATH,
};
export const WORDMARK: BrandShape = {
  viewBox: "628 106 2124 292",
  x: 628,
  y: 106,
  width: 2124,
  height: 292,
  d: WORDMARK_PATH,
};

function svg(
  width: number,
  height: number,
  body: string,
  viewBox = `0 0 ${width} ${height}`,
): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" width="${width}" height="${height}"><title>AgenticPages</title>${body}</svg>\n`;
}

/** The boxed page and dot from the color and white-dot artwork. */
export function markBody(fill = BRAND_INK): string {
  const symbol = fill === WHITE ? BRAND_INK : WHITE;
  return (
    `<rect width="512" height="512" rx="116" fill="${fill}"/>` +
    `<g transform="translate(76.8 76.8) scale(0.7)"><g fill="${symbol}">` +
    `<rect x="56" y="56" width="260" height="114" rx="20"/><rect x="56" y="196" width="400" height="260" rx="20"/>` +
    `<circle cx="399" cy="113" r="57" fill="${BRAND_ACCENT}"/></g></g>`
  );
}

/** Render the standalone brand mark in the requested color. */
export function markSvg(fill = BRAND_INK): string {
  return svg(512, 512, markBody(fill));
}

/** Render the browser tab icon. */
export function faviconSvg(): string {
  const style = `<style>@media (prefers-color-scheme:dark){svg>rect{fill:${WHITE}}svg>g>g{fill:${BRAND_INK}}}</style>`;
  return svg(512, 512, style + markBody());
}

/** Render the AgenticPages wordmark. */
export function wordmarkSvg(fill = BRAND_INK): string {
  return svg(
    WORDMARK.width,
    WORDMARK.height,
    `<path fill="${fill}" d="${WORDMARK.d}"/>`,
    WORDMARK.viewBox,
  );
}

/** Render the complete logo with the mark above the wordmark. */
export function logoSvg(fill = BRAND_INK): string {
  return svg(
    977,
    722,
    `<g transform="translate(232.5 0) scale(1)">${markBody(fill)}</g><path fill="${fill}" d="${STACKED_WORDMARK_PATH}"/>`,
  );
}

/** Render the mark and wordmark side by side. */
export function logoHorizontalSvg(fill = BRAND_INK): string {
  return svg(2764, 512, `${markBody(fill)}<path fill="${fill}" d="${WORDMARK.d}"/>`);
}
