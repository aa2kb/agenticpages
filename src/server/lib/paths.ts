import { badRequest } from "./errors";

/** A safe site-relative file path: no leading slash, no `..`, no empty parts, no control characters. */
export function normalizePath(input: string): string {
  let p = input.replaceAll("\\", "/").replace(/^\.\/+/, "").replace(/^\/+/, "");
  if (!p || p.length > 512) throw badRequest("File path is empty or too long");
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(p)) throw badRequest("File path has control characters");
  const parts = p.split("/");
  if (parts.some((s) => s === "" || s === "." || s === "..")) throw badRequest("File path can't contain empty, '.' or '..' parts");
  p = parts.join("/");
  return p;
}

/** True for entries that should never be uploaded from a folder or zip. */
export function isHiddenEntry(path: string): boolean {
  return path.startsWith("__MACOSX/") || path.split("/").some((s) => s.startsWith(".") && s !== ".well-known");
}

/** index.html first, then the first html file, then the first pdf, then the first ppt/pptx (alphabetical). */
export function detectDefaultPage(paths: string[]): string | null {
  const sorted = [...paths].sort();
  const lower = (p: string) => p.toLowerCase();
  const rootIndex = sorted.find((p) => lower(p) === "index.html");
  if (rootIndex) return rootIndex;
  const html = sorted.find((p) => /\.html?$/.test(lower(p)));
  if (html) return html;
  const pdf = sorted.find((p) => lower(p).endsWith(".pdf"));
  if (pdf) return pdf;
  return sorted.find((p) => /\.pptx?$/.test(lower(p))) ?? null;
}
