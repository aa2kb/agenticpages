import { join } from "node:path";

import type { ListState } from "./list-state.ts";
import type { Options } from "./parse-options.ts";
import type { Repository } from "./repository.ts";
import { runCommand } from "./run-command.ts";
import { sumCounts } from "./sum-counts.ts";
import { writeKnownProblems } from "./write-known-problems.ts";

/** Takes solved problems off the list, and adds the list to the commit when asked. */
export async function shortenList(
  { name, root }: Repository,
  path: string,
  { mode, state }: { readonly mode: Options["list"]; readonly state: ListState },
): Promise<string> {
  const change = `${sumCounts(state.saved.problems)} to ${sumCounts(state.found.problems)}`;
  if (mode === "exact") throw new Error(`${name}: ${path} is out of date (${change}). Run lint.`);
  writeKnownProblems(join(root, path), state.found);
  if (mode === "stage") await runCommand({ args: ["add", path], folder: root, program: "git" });
  return `${name}: passed. Known problems went from ${change}. Commit ${path} too.`;
}
