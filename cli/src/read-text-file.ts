import { readFile } from "node:fs/promises";

import { isSystemError } from "./is-system-error";

/** The text of a file, or null when it is missing or can't be read. */
export async function readTextFile(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if (isSystemError(error)) return null;
    throw error;
  }
}
