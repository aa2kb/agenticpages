import { findConfigProblems } from "./find-config-problems.ts";
import { findEmptyPatterns } from "./find-empty-patterns.ts";
import { findExceptionProblems } from "./find-exception-problems.ts";
import { findFormatProblems } from "./find-format-problems.ts";
import { findLintProblems } from "./find-lint-problems.ts";
import { findLongScripts } from "./find-long-scripts.ts";
import { findLooseProjects } from "./find-loose-projects.ts";
import { findScriptProblems } from "./find-script-problems.ts";
import { findSkippedOwnFiles } from "./find-skipped-own-files.ts";
import { findTypeProblems } from "./find-type-problems.ts";
import { findUntypedFiles } from "./find-untyped-files.ts";
import type { Problem } from "./problem.ts";
import type { Repository } from "./repository.ts";

/** Runs every check on a repository and returns everything it found. */
export async function findProblems(repository: Repository): Promise<readonly Problem[]> {
  const found = await Promise.all([
    findLintProblems(repository),
    findFormatProblems(repository),
    findTypeProblems(repository),
    findLooseProjects(repository),
    findScriptProblems(repository),
  ]);
  return [
    ...found.flat(),
    ...findLongScripts(repository),
    ...findSkippedOwnFiles(repository),
    ...findUntypedFiles(repository),
    ...findConfigProblems(repository),
    ...findEmptyPatterns(repository),
    ...findExceptionProblems(repository),
  ];
}
