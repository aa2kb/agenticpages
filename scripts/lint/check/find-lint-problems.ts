import { dropUnstableProblems } from "./drop-unstable-problems.ts";
import { findTool } from "./find-tool.ts";
import { parseLintReport } from "./parse-lint-report.ts";
import type { Problem } from "./problem.ts";
import type { Repository } from "./repository.ts";
import { runCommand } from "./run-command.ts";

const script = /\.[cm]?[jt]sx?$/u;

/** Runs every lint rule on a repository, with the types of its packages. */
export async function findLintProblems({ files, root }: Repository): Promise<readonly Problem[]> {
  if (!files.some((file) => script.test(file))) return [];
  const typeChecker = `OXLINT_TSGOLINT_PATH=${findTool("tsgolint")}`;
  const { errors, output } = await runCommand({
    args: [
      typeChecker,
      findTool("oxlint"),
      "--disable-nested-config",
      "--no-ignore=cli",
      "--format",
      "json",
      ".",
    ],
    folder: root,
    program: "env",
  });
  if (!output.trimStart().startsWith("{")) throw new Error(`The linter failed. ${errors}${output}`);
  return dropUnstableProblems(parseLintReport(output));
}
