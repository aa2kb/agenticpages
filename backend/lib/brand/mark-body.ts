import { BRAND_ACCENT, BRAND_INK, WHITE } from "./shapes";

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
