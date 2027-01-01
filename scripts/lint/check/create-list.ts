import { join } from "node:path";

import type { ListState } from "./list-state.ts";
import type { Repository } from "./repository.ts";
import { sumCounts } from "./sum-counts.ts";
import { writeKnownProblems } from "./write-known-problems.ts";

/** Makes the first list, or a new one after the rules changed. Refuses any other rewrite. */
export function createList(
  { name, root }: Repository,
  path: string,
  { committed, found }: ListState,
): string {
  if (committed?.rules === found.rules) {
    throw new Error(`${name}: the rules did not change, so ${path} can only get shorter.`);
  }
  writeKnownProblems(join(root, path), found);
  return `${name}: ${path} now lists ${sumCounts(found.problems)} known problems.`;
}
