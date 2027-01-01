import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import type { KnownProblems } from "./known-problems.ts";

/** Saves the list with one line per rule, so that changes are easy to read and merge. */
export function writeKnownProblems(path: string, list: KnownProblems): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(list, undefined, 2)}\n`);
}
