import type { Stats } from "node:fs";
import { stat } from "node:fs/promises";

import { isSystemError } from "./is-system-error";

/** What a file or folder is, or null when it is missing or can't be read. */
export async function readFileInfo(path: string): Promise<Stats | null> {
  try {
    return await stat(path);
  } catch (error) {
    if (isSystemError(error)) return null;
    throw error;
  }
}
