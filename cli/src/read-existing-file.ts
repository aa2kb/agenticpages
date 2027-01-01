import type { Stats } from "node:fs";

import { readFileInfo } from "./read-file-info";
import { UsageError } from "./types";

/** What the file or folder at `path` is. Without one, the error names it as the person typed it. */
export async function readExistingFile(path: string, typed: string): Promise<Stats> {
  const info = await readFileInfo(path);
  if (!info) throw new UsageError(`${typed} does not exist`);
  return info;
}
