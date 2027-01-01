import type { ProblemCounts } from "./known-problems.ts";
import { nameProblem } from "./name-problem.ts";
import type { Problem } from "./problem.ts";

/** Adds up the problems per file and rule, in alphabetical order. */
export function countProblems(problems: readonly Problem[]): ProblemCounts {
  const files = new Map<string, Map<string, number>>();
  for (const problem of problems) {
    const counts = files.get(problem.file) ?? new Map<string, number>();
    const name = nameProblem(problem);
    counts.set(name, (counts.get(name) ?? 0) + problem.weight);
    files.set(problem.file, counts);
  }
  const sorted = [...files].toSorted(([left], [right]) => left.localeCompare(right));
  return Object.fromEntries(
    sorted.map(([file, counts]) => [
      file,
      Object.fromEntries([...counts].toSorted(([left], [right]) => left.localeCompare(right))),
    ]),
  );
}
