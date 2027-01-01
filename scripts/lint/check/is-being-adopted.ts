import { isRecord } from "./is-record.ts";
import { runCommand } from "./run-command.ts";
import { usesSharedRules } from "./uses-shared-rules.ts";

const mainBranch = "origin/main";

async function runGit(root: string, args: readonly string[]): Promise<string | undefined> {
  const { exitCode, output } = await runCommand({ args, folder: root, program: "git" });
  return exitCode === 0 ? output : undefined;
}

/**
 * Tells whether the standard is still on its way into a repository: the main branch on GitHub does
 * not use the shared rules yet. Until then a commit may hold unfinished repairs.
 */
export async function isBeingAdopted(root: string): Promise<boolean> {
  const branch = await runGit(root, ["rev-parse", "--verify", "--quiet", mainBranch]);
  if (branch === undefined) return false;
  const text = await runGit(root, ["show", `${mainBranch}:.oxlintrc.json`]);
  if (text === undefined) return true;
  const config: unknown = JSON.parse(text);
  return !(isRecord(config) && usesSharedRules(config.extends));
}
