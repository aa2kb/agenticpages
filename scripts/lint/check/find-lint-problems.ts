import { dropUnstableProblems } from "./drop-unstable-problems.ts";
import { parseLintReport } from "./parse-lint-report.ts";
import type { Problem } from "./problem.ts";
import type { Repository } from "./repository.ts";
import { runLinter } from "./run-linter.ts";

const script = /\.[cm]?[jt]sx?$/u;

/** Runs every lint rule on a repository, with the types of its packages. */
export async function findLintProblems({ files, root }: Repository): Promise<readonly Problem[]> {
  if (!files.some((file) => script.test(file))) return [];
  return dropUnstableProblems(parseLintReport(await runLinter(root)));
}
