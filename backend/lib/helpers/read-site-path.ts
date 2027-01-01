import { HttpError } from "./errors";
import { normalizePath } from "./paths";

/** Like `normalizePath`, but null for a path that can't be a file of a site. */
export function readSitePath(input: string): string | null {
  try {
    return normalizePath(input);
  } catch (error) {
    if (error instanceof HttpError) return null;
    throw error;
  }
}
