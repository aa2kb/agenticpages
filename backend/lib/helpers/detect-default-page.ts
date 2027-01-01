import { sortStrings } from "./sort-strings";
/** index.html first, then the first html file, then the first pdf, then the first ppt/pptx (alphabetical). */
export function detectDefaultPage(paths: string[]): string | null {
  const sorted = sortStrings(paths);

  const rootIndex = sorted.find((p) => p.toLowerCase() === "index.html");
  if (rootIndex) return rootIndex;
  const html = sorted.find((p) => /\.html?$/.test(p.toLowerCase()));
  if (html) return html;
  const pdf = sorted.find((p) => p.toLowerCase().endsWith(".pdf"));
  if (pdf) return pdf;
  return sorted.find((p) => /\.pptx?$/.test(p.toLowerCase())) ?? null;
}
