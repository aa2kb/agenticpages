/**
 * Checks GitHub Actions workflows against the CI rules. For every job that runs on a runner (`runs-on`):
 * - Time limit: `timeout-minutes` is set and at most 5. GitHub's default is 6 hours, so a stuck job would burn
 *   minutes for hours. 5 is a hard maximum with no exceptions: a slower job is made faster (parallel jobs,
 *   caching, running only affected checks).
 * - Runner: every job, in public and private repos alike, runs on a GitHub-hosted runner (`ubuntu-latest` for
 *   Linux; `windows-*` and `macos-*` stay as they are). Any other label, such as `sengi-*` or `self-hosted`, fails.
 *   A label set by an expression (`${{ ... }}`) cannot be checked here and is allowed.
 * A job that calls a reusable workflow (`uses:`) cannot set either; the called workflow's own jobs do.
 *
 * Usage: node scripts/check-workflows.ts [workflow folder ...] (default .github/workflows).
 * The private deployment repository passes its release workflow directory explicitly.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { parseArgs } from "./workflow-args.ts";
import { jobProblems, MAX_MINUTES } from "./workflow-jobs.ts";

export { jobProblems, MAX_MINUTES, type JobProblem } from "./workflow-jobs.ts";
export { parseArgs } from "./workflow-args.ts";
export { GITHUB_HOSTED, nonGitHubLabels } from "./runner-labels.ts";
/** Check runner and timeout settings in each workflow folder. */
export function checkFolders(folders: string[]): { files: number; problems: string[] } {
  const problems: string[] = [];
  let files = 0;
  for (const folder of folders) {
    if (!existsSync(folder)) continue;
    for (const name of readdirSync(folder)
      .filter((file) => /\.ya?ml$/.test(file))
      .toSorted()) {
      files++;
      const path = join(folder, name);
      for (const problem of jobProblems(readFileSync(path, "utf8"))) {
        problems.push(`${path}:${problem.line} job "${problem.job}" ${problem.reason}`);
      }
    }
  }
  return { files, problems };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const { files, problems } = checkFolders(parseArgs(process.argv.slice(2)));
  if (process.argv.length === 2 && files) {
    problems.push("This repository must have no workflow files.");
  }
  if (problems.length > 0) {
    console.error(problems.join("\n"));
    console.error("See the rules at the top of scripts/check-workflows.ts.");
    process.exit(1);
  }
  console.log(
    `check-workflows: ${files} workflow files, every runner job sets timeout-minutes of at most ${MAX_MINUTES} and runs on a GitHub-hosted runner`,
  );
}
