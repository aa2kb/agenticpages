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
  const path = input
    .replaceAll("\\", "/")
    .replace(/^\.\/+/, "")
    .replace(/^\/+/, "");
  if (!path || path.length > MAX_PATH_LENGTH) throw badRequest("File path is empty or too long");
  // oxlint-disable-next-line no-control-regex -- finds control characters in file paths on purpose
  if (/[\u0000-\u001F\u007F]/.test(path)) throw badRequest("File path has control characters");
  const parts = path.split("/");
  if (parts.some((s) => s === "" || s === "." || s === "..")) {
    throw badRequest("File path can't contain empty, '.' or '..' parts");
  }
  if (parts.length > MAX_PATH_DEPTH + 1) {
    throw badRequest(`File path is more than ${MAX_PATH_DEPTH} folders deep`);
  }
  if (parts.some((s) => s.length > MAX_SEGMENT_LENGTH)) {
    throw badRequest(`A file or folder name is longer than ${MAX_SEGMENT_LENGTH} characters`);
  }
  return parts.join("/");
}
export { isHiddenEntry } from "./is-hidden-entry";
export { detectDefaultPage } from "./detect-default-page";
