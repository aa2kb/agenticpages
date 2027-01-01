function firstMatch(paths: string[], pattern: RegExp): string | null {
  let first: string | null = null;
  for (const path of paths) {
    if ((first === null || path < first) && pattern.test(path.toLowerCase())) first = path;
  }
  return first;
}
/** Same default page choice as the server: index.html, first html, first pdf, first ppt(x). */
export function detectDefaultPage(paths: string[]): string | null {
  return (
    firstMatch(paths, /^index\.html$/) ??
    firstMatch(paths, /\.html?$/) ??
    firstMatch(paths, /\.pdf$/) ??
    firstMatch(paths, /\.pptx?$/)
  );
}
