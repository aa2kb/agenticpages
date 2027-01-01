import type { KnownProblems } from "./known-problems.ts";
import { parseKnownProblems } from "./parse-known-problems.ts";
import { runCommand } from "./run-command.ts";

/** Reads the known-problems list as it was in the last commit. */
export async function readCommittedList(
  root: string,
  path: string,
): Promise<KnownProblems | undefined> {
  const args = ["show", `HEAD:./${path}`];
  const { exitCode, output } = await runCommand({ args, folder: root, program: "git" });
  return exitCode === 0 ? parseKnownProblems(JSON.parse(output)) : undefined;
}
