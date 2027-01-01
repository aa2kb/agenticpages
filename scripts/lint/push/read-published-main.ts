import type { CommandResult } from "../check/run-command.ts";
import { runCommand } from "../check/run-command.ts";

/** Leaves the branches and FETCH_HEAD of the clone as they are. */
const quietly = [
  "--quiet",
  "--no-tags",
  "--no-write-fetch-head",
  "--recurse-submodules=no",
  "--refmap=",
];

/** Runs Git without ever waiting for a password. */
async function runGit(root: string, args: readonly string[]): Promise<CommandResult> {
  const placed = ["GIT_TERMINAL_PROMPT=0", "git", ...args];
  return runCommand({ args: placed, folder: root, program: "env" });
}

/** An address can hold a password, so only the answer of Git is shown, which leaves it out. */
async function askGitHub(root: string, args: readonly string[]): Promise<string> {
  const { errors, exitCode, output } = await runGit(root, args);
  if (exitCode !== 0) throw new Error(`GitHub did not give its main branch. ${errors}`);
  return output;
}

/**
 * Reads which commit the main branch on GitHub is at, and gets it when it is not here yet. The
 * origin/main of a clone can be old, or the one of a local folder with commits that were never pushed.
 */
export async function readPublishedMain(root: string, address: string): Promise<string> {
  const branch = "refs/heads/main";
  const answer = await askGitHub(root, ["ls-remote", address, branch]);
  const [commit = ""] = answer.split("\t");
  if (commit === "") throw new Error("This repository has no main branch on GitHub.");
  const { exitCode } = await runGit(root, ["cat-file", "-e", `${commit}^{commit}`]);
  if (exitCode !== 0) await askGitHub(root, ["fetch", ...quietly, address, branch]);
  return commit;
}
