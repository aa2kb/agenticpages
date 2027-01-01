/** Wrap a brand drawing in an SVG with its intrinsic dimensions. */

export function svg(
  {
    width,
    height,
    viewBox = `0 0 ${width} ${height}`,
  }: { width: number; height: number; viewBox?: string },
  body: string,
): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" width="${width}" height="${height}"><title>AgenticPages</title>${body}</svg>\n`;
}
