import { badRequest } from "./errors";

/** Longest file path, folders included. */
export const MAX_PATH_LENGTH = 512;
/** Most folders a file path can sit in. */
export const MAX_PATH_DEPTH = 32;
/** Longest single file or folder name. */
export const MAX_SEGMENT_LENGTH = 255;

/**
 * A safe site-relative file path: backslashes become slashes and a leading `./` or `/` is dropped; no `..`,
 * no empty parts, no control characters (NUL included), at most 512 characters, 32 folders deep and 255 per name.
 */
export function normalizePath(input: string): string {
  let p = input
    .replaceAll("\\", "/")
    .replace(/^\.\/+/, "")
    .replace(/^\/+/, "");
  if (!p || p.length > MAX_PATH_LENGTH) throw badRequest("File path is empty or too long");
  // oxlint-disable-next-line no-control-regex -- finds control characters in file paths on purpose
  if (/[\u0000-\u001F\u007F]/.test(p)) throw badRequest("File path has control characters");
  const parts = p.split("/");
  if (parts.some((s) => s === "" || s === "." || s === "..")) {
    throw badRequest("File path can't contain empty, '.' or '..' parts");
  }
  if (parts.length > MAX_PATH_DEPTH + 1) {
    throw badRequest(`File path is more than ${MAX_PATH_DEPTH} folders deep`);
  }
  if (parts.some((s) => s.length > MAX_SEGMENT_LENGTH)) {
    throw badRequest(`A file or folder name is longer than ${MAX_SEGMENT_LENGTH} characters`);
  }
  p = parts.join("/");
  return p;
}

/** True for entries that should never be uploaded from a folder or zip. */
export function isHiddenEntry(path: string): boolean {
  return (
    path.startsWith("__MACOSX/") ||
    path.split("/").some((s) => s.startsWith(".") && s !== ".well-known")
  );
}

/** index.html first, then the first html file, then the first pdf, then the first ppt/pptx (alphabetical). */
export function detectDefaultPage(paths: string[]): string | null {
  const sorted = [...paths].sort();
  const lower = (p: string): string => p.toLowerCase();
  const rootIndex = sorted.find((p) => lower(p) === "index.html");
  if (rootIndex) return rootIndex;
  const html = sorted.find((p) => /\.html?$/.test(lower(p)));
  if (html) return html;
  const pdf = sorted.find((p) => lower(p).endsWith(".pdf"));
  if (pdf) return pdf;
  return sorted.find((p) => /\.pptx?$/.test(lower(p))) ?? null;
}
